import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";

type Status = "checking" | "ok" | "down";

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];
const MAX_AUTO_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

async function probe(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch("/api/public/health", {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { ok?: boolean };
      return body.ok === true;
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return false;
  }
}

/**
 * Non-blocking HealthGate (Ticket 06)
 *
 * Renders the application shell and route content immediately without blocking on the
 * health probe. If a health probe failure or outage is detected after retries,
 * it displays an accessible non-blocking alert banner with a manual retry button
 * at the top of the screen instead of a full-screen wall.
 */
export function HealthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("checking");
  const [_retrying, setRetrying] = useState(false);
  const attempts = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runProbe = useCallback(async () => {
    const ok = await probe();
    if (ok) {
      attempts.current = 0;
      setRetrying(false);
      setStatus("ok");
      return;
    }
    attempts.current += 1;
    if (attempts.current < MAX_AUTO_ATTEMPTS) {
      setRetrying(true);
      timer.current = setTimeout(
        runProbe,
        RETRY_DELAYS_MS[attempts.current - 1] ?? 8000,
      );
    } else {
      setRetrying(false);
      setStatus("down");
    }
  }, []);

  useEffect(() => {
    void runProbe();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [runProbe]);

  return (
    <>
      {status === "down" && (
        <aside
          role="alert"
          aria-live="polite"
          className="sticky top-0 z-50 flex items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-950 shadow-xs backdrop-blur dark:text-amber-100"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0 text-amber-800 dark:text-amber-400" />
            <span>
              <strong>Connection Warning:</strong> The server or database health
              probe is unreachable. Some operations may fail.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-amber-500/40 bg-background/80 px-2.5 text-xs hover:bg-amber-500/20"
              onClick={() => {
                attempts.current = 0;
                setStatus("checking");
                void runProbe();
              }}
            >
              <RefreshCw className="mr-1.5 size-3" />
              Retry Probe
            </Button>
          </div>
        </aside>
      )}
      {children}
    </>
  );
}
