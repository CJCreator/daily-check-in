/**
 * Hands a browser error to the reporter. Does nothing until VITE_SENTRY_DSN is set at build time.
 * The reporter is loaded only when an error happens, to keep it out of the entry file.
 */
const DSN = import.meta.env["VITE_SENTRY_DSN"] as string | undefined;

type Report = (
  error: unknown,
  context: { where: string; path?: string | undefined },
) => Promise<void>;
let reporter: Promise<Report> | undefined;

export function reportClientError(error: unknown, where: string): void {
  if (!DSN || typeof window === "undefined") return;
  const path = window.location.pathname;
  reporter ??= import("@/lib/error-report").then((m) => m.createReporter(DSN));
  reporter
    .then((report) => report(error, { where, path }))
    .catch(() => {
      // The reporter file could not be loaded; allow another try next time.
      reporter = undefined;
    });
}

/** Reports errors nothing else caught. Returns the function that stops listening. */
export function listenForUncaughtErrors(): () => void {
  if (!DSN) return () => {};
  const onError = (event: ErrorEvent) =>
    reportClientError(event.error, "window");
  const onRejection = (event: PromiseRejectionEvent) =>
    reportClientError(event.reason, "promise");
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
