/**
 * Real-User Performance Telemetry (Ticket 03)
 *
 * Implements PII-free, sampled client-side Web Vitals and route transition timing,
 * server function duration recording, 30-day retention cleanup, and percentile metrics
 * calculation for the System Health Performance tab.
 *
 * Adheres strictly to Zero Third-Party APM/Analytics SDK policy.
 */

export interface RouteTransitionMetric {
  id: string;
  route: string;
  fromRoute: string | null;
  durationMs: number;
  timestamp: number; // epoch ms
}

export interface WebVitalMetric {
  id: string;
  name: "LCP" | "INP" | "CLS" | "FID";
  value: number; // ms for LCP/INP/FID, unitless score for CLS
  route: string;
  rating: "good" | "needs-improvement" | "poor";
  timestamp: number;
}

export interface ServerFunctionMetric {
  id: string;
  functionName: string;
  durationMs: number;
  queryCount: number;
  success: boolean;
  timestamp: number;
}

export interface TelemetryStore {
  transitions: RouteTransitionMetric[];
  webVitals: WebVitalMetric[];
  serverFunctions: ServerFunctionMetric[];
}

const STORAGE_KEY = "cid:telemetry:v1";
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_SAMPLES_PER_CATEGORY = 500;

/**
 * Strips UUIDs, emails, numbers, and URL query params to guarantee PII-free path telemetry.
 * E.g., "/employees/123e4567-e89b-12d3-a456-426614174000" -> "/employees/:id"
 *       "/auth?token=abc" -> "/auth"
 */
export function sanitizeRoutePath(rawPath: string): string {
  if (!rawPath) return "/";
  let clean = rawPath.split("?")[0]!.split("#")[0]!;

  // Replace UUIDs
  clean = clean.replace(
    /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g,
    ":id",
  );

  // Replace emails if any slipped into path
  clean = clean.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    ":email",
  );

  // Replace purely numeric segments (e.g. /employees/42)
  clean = clean.replace(/\/\d+(?=\/|$)/g, "/:id");

  return clean || "/";
}

/** Determines whether a given event should be sampled based on sampleRate (0.0 to 1.0). */
export function shouldSample(rate = 0.1, randomFn = Math.random): boolean {
  if (rate >= 1) return true;
  if (rate <= 0) return false;
  return randomFn() < rate;
}

/** Purges samples older than the 30-day retention window. */
export function purgeExpiredSamples<T extends { timestamp: number }>(
  items: T[],
  now = Date.now(),
  retentionWindowMs = RETENTION_MS,
): T[] {
  const cutoff = now - retentionWindowMs;
  return items.filter((item) => item.timestamp >= cutoff);
}

/** Calculates the specified percentile (e.g. 75, 95) from an array of numbers. */
export function calculatePercentile(
  values: number[],
  percentile: number,
): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (percentile <= 0) return sorted[0]!;
  if (percentile >= 100) return sorted[sorted.length - 1]!;

  const index = (percentile / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  if (lower === upper) return sorted[lower]!;
  return Math.round(sorted[lower]! * (1 - weight) + sorted[upper]! * weight);
}

export interface RouteSummary {
  route: string;
  sampleCount: number;
  p50: number;
  p75: number;
  p95: number;
  avg: number;
  min: number;
  max: number;
}

/** Aggregates route transition metrics and computes percentiles by route. */
export function aggregateRouteMetrics(
  transitions: RouteTransitionMetric[],
  filter?: { fromTimestamp?: number; toTimestamp?: number },
): RouteSummary[] {
  const filtered = transitions.filter((t) => {
    if (filter?.fromTimestamp && t.timestamp < filter.fromTimestamp)
      return false;
    if (filter?.toTimestamp && t.timestamp > filter.toTimestamp) return false;
    return true;
  });

  const byRoute = new Map<string, number[]>();
  for (const t of filtered) {
    const list = byRoute.get(t.route) ?? [];
    list.push(t.durationMs);
    byRoute.set(t.route, list);
  }

  const summaries: RouteSummary[] = [];
  for (const [route, durations] of byRoute.entries()) {
    const sum = durations.reduce((acc, v) => acc + v, 0);
    const avg = Math.round(sum / durations.length);
    summaries.push({
      route,
      sampleCount: durations.length,
      p50: calculatePercentile(durations, 50),
      p75: calculatePercentile(durations, 75),
      p95: calculatePercentile(durations, 95),
      avg,
      min: Math.min(...durations),
      max: Math.max(...durations),
    });
  }

  // Sort by p75 descending (slowest first)
  return summaries.sort((a, b) => b.p75 - a.p75);
}

// In-memory fallback if localStorage is unavailable
let memoryStore: TelemetryStore = {
  transitions: [],
  webVitals: [],
  serverFunctions: [],
};

export function loadTelemetryStore(): TelemetryStore {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return memoryStore;
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return memoryStore;
    const parsed = JSON.parse(raw) as TelemetryStore;
    const now = Date.now();
    return {
      transitions: purgeExpiredSamples(parsed.transitions ?? [], now),
      webVitals: purgeExpiredSamples(parsed.webVitals ?? [], now),
      serverFunctions: purgeExpiredSamples(parsed.serverFunctions ?? [], now),
    };
  } catch {
    return memoryStore;
  }
}

export function saveTelemetryStore(store: TelemetryStore): void {
  memoryStore = store;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    }
  } catch {
    // Ignore quota errors
  }
}

/** Records a client route transition if sampled. */
export function recordRouteTransition(
  toPath: string,
  durationMs: number,
  fromPath?: string | null,
  sampleRate = 0.2,
): void {
  if (!shouldSample(sampleRate)) return;

  const metric: RouteTransitionMetric = {
    id: `rt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    route: sanitizeRoutePath(toPath),
    fromRoute: fromPath ? sanitizeRoutePath(fromPath) : null,
    durationMs: Math.round(durationMs),
    timestamp: Date.now(),
  };

  const store = loadTelemetryStore();
  store.transitions.push(metric);
  if (store.transitions.length > MAX_SAMPLES_PER_CATEGORY) {
    store.transitions.shift();
  }
  saveTelemetryStore(store);
}

/** Records a Web Vital metric (LCP, INP, CLS) if sampled. */
export function recordWebVital(
  name: "LCP" | "INP" | "CLS" | "FID",
  value: number,
  route: string,
  sampleRate = 0.2,
): void {
  if (!shouldSample(sampleRate)) return;

  let rating: "good" | "needs-improvement" | "poor" = "good";
  if (name === "LCP") {
    rating =
      value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
  } else if (name === "INP" || name === "FID") {
    rating =
      value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
  } else if (name === "CLS") {
    rating =
      value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
  }

  const metric: WebVitalMetric = {
    id: `wv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    value: Number(value.toFixed(2)),
    route: sanitizeRoutePath(route),
    rating,
    timestamp: Date.now(),
  };

  const store = loadTelemetryStore();
  store.webVitals.push(metric);
  if (store.webVitals.length > MAX_SAMPLES_PER_CATEGORY) {
    store.webVitals.shift();
  }
  saveTelemetryStore(store);
}

/** Records a server function execution measurement. */
export function recordServerFunction(
  functionName: string,
  durationMs: number,
  queryCount: number,
  success: boolean,
): void {
  const metric: ServerFunctionMetric = {
    id: `sf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    functionName,
    durationMs: Math.round(durationMs),
    queryCount,
    success,
    timestamp: Date.now(),
  };

  const store = loadTelemetryStore();
  store.serverFunctions.push(metric);
  if (store.serverFunctions.length > MAX_SAMPLES_PER_CATEGORY) {
    store.serverFunctions.shift();
  }
  saveTelemetryStore(store);
}
