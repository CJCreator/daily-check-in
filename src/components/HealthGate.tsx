import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CloudOff, RefreshCw } from "lucide-react";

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
 * Wraps the app and verifies the server + database are reachable before
 * rendering children. If the probe fails (interrupted request, server down),
 * it retries a few times with backoff and then shows a recovery screen with a
 * refresh action instead of leaving a blank screen.
 */
export function HealthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("checking");
  const [retrying, setRetrying] = useState(false);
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

  if (status === "ok") return <>{children}</>;

  if (status === "checking" || retrying) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="text-center">
          <div className="mx-auto h-8 w-8 motion-safe:animate-spin rounded-full border-2 border-muted border-t-primary" />
          <p className="mt-4 text-sm text-muted-foreground">
            {retrying ? "Reconnecting…" : "Checking connection…"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <CloudOff className="mx-auto h-10 w-10 text-muted-foreground" />
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-foreground">
          We're temporarily unavailable
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The app can't reach the server or database right now. This is usually
          brief — try refreshing in a moment.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              attempts.current = 0;
              setStatus("checking");
              void runProbe();
            }}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Try again
          </Button>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Refresh page
          </Button>
        </div>
      </div>
    </div>
  );
}
