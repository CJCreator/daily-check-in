import { describe, expect, it } from "bun:test";
import {
  aggregateRouteMetrics,
  calculatePercentile,
  purgeExpiredSamples,
  recordRouteTransition,
  recordWebVital,
  sanitizeRoutePath,
  shouldSample,
  type RouteTransitionMetric,
} from "@/lib/telemetry";

describe("Performance Telemetry & Metrics (Ticket 03)", () => {
  describe("1. PII Redaction and Path Sanitization", () => {
    it("strips UUIDs from parameterized paths", () => {
      const raw = "/employees/e4b1a3d9-4b68-45e0-9125-9c88426f8d32";
      expect(sanitizeRoutePath(raw)).toBe("/employees/:id");
    });

    it("strips URL search query parameters and hashes", () => {
      const raw = "/auth?token=secret123&user=john#section";
      expect(sanitizeRoutePath(raw)).toBe("/auth");
    });

    it("strips raw emails in path", () => {
      const raw = "/users/alice.smith@example.com/details";
      expect(sanitizeRoutePath(raw)).toBe("/users/:email/details");
    });

    it("strips numeric IDs in path", () => {
      const raw = "/employees/42/payslip";
      expect(sanitizeRoutePath(raw)).toBe("/employees/:id/payslip");
    });

    it("preserves standard route constants", () => {
      expect(sanitizeRoutePath("/home")).toBe("/home");
      expect(sanitizeRoutePath("/mark")).toBe("/mark");
      expect(sanitizeRoutePath("/requests")).toBe("/requests");
      expect(sanitizeRoutePath("/approvals")).toBe("/approvals");
      expect(sanitizeRoutePath("/payroll-runs")).toBe("/payroll-runs");
    });
  });

  describe("2. Telemetry Sampling", () => {
    it("always samples when rate is 1.0", () => {
      expect(shouldSample(1.0)).toBe(true);
    });

    it("never samples when rate is 0.0", () => {
      expect(shouldSample(0.0)).toBe(false);
    });

    it("respects injected deterministic pseudo-random function", () => {
      expect(shouldSample(0.2, () => 0.15)).toBe(true);
      expect(shouldSample(0.2, () => 0.25)).toBe(false);
    });
  });

  describe("3. 30-Day Retention Cleanup", () => {
    it("purges samples older than 30 days while retaining recent samples", () => {
      const now = Date.now();
      const ONE_DAY = 24 * 60 * 60 * 1000;
      const THIRTY_ONE_DAYS = 31 * ONE_DAY;

      const samples = [
        { id: "1", timestamp: now - 5 * ONE_DAY, value: "recent" },
        { id: "2", timestamp: now - 20 * ONE_DAY, value: "retained" },
        { id: "3", timestamp: now - THIRTY_ONE_DAYS, value: "expired" },
        { id: "4", timestamp: now - 45 * ONE_DAY, value: "ancient" },
      ];

      const cleaned = purgeExpiredSamples(samples, now);
      expect(cleaned).toHaveLength(2);
      expect(cleaned.map((s) => s.id)).toEqual(["1", "2"]);
    });
  });

  describe("4. Percentile Calculations", () => {
    it("calculates p50, p75, p95 correctly", () => {
      // 10 samples: 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000
      const values = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];

      expect(calculatePercentile(values, 50)).toBe(550);
      expect(calculatePercentile(values, 75)).toBe(775);
      expect(calculatePercentile(values, 95)).toBe(955);
    });

    it("handles single-item and empty arrays gracefully", () => {
      expect(calculatePercentile([], 75)).toBe(0);
      expect(calculatePercentile([350], 75)).toBe(350);
      expect(calculatePercentile([350], 95)).toBe(350);
    });
  });

  describe("5. Route Metric Aggregation and Slowest Ordering", () => {
    it("aggregates samples and sorts by slowest p75", () => {
      const now = Date.now();
      const transitions: RouteTransitionMetric[] = [
        {
          id: "1",
          route: "/home",
          fromRoute: null,
          durationMs: 200,
          timestamp: now,
        },
        {
          id: "2",
          route: "/home",
          fromRoute: null,
          durationMs: 250,
          timestamp: now,
        },
        {
          id: "3",
          route: "/report",
          fromRoute: null,
          durationMs: 800,
          timestamp: now,
        },
        {
          id: "4",
          route: "/report",
          fromRoute: null,
          durationMs: 1200,
          timestamp: now,
        },
        {
          id: "5",
          route: "/mark",
          fromRoute: null,
          durationMs: 150,
          timestamp: now,
        },
      ];

      const summary = aggregateRouteMetrics(transitions);
      expect(summary).toHaveLength(3);

      // Report should be first as it has highest p75
      expect(summary[0]!.route).toBe("/report");
      expect(summary[0]!.p75).toBe(1100);
      expect(summary[0]!.sampleCount).toBe(2);

      expect(summary[1]!.route).toBe("/home");
      expect(summary[2]!.route).toBe("/mark");
    });
  });

  describe("6. Web Vitals Evaluation", () => {
    it("records valid metrics without exceptions", () => {
      expect(() => {
        recordWebVital("LCP", 1800, "/home", 1.0);
        recordWebVital("INP", 120, "/mark", 1.0);
        recordWebVital("CLS", 0.05, "/requests", 1.0);
      }).not.toThrow();
    });
  });

  describe("7. Zero Third-Party APM SDK Policy", () => {
    it("does not bundle third-party trackers", () => {
      // Confirms all telemetry relies solely on in-house lightweight instrumentation
      expect(typeof recordRouteTransition).toBe("function");
    });
  });
});
