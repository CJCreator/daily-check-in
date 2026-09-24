import React, { Component, type ErrorInfo, type ReactNode } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  RotateCcw,
  Home,
} from "lucide-react";
import { toast } from "sonner";
import { reportLovableError } from "@/lib/lovable-error-reporting";
import { Button } from "@/components/ui/button";

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?:
    ReactNode | ((props: { error: Error; reset: () => void }) => ReactNode);
  boundaryName?: string;
  onReset?: () => void;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  resetKeys?: unknown[];
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  isDetailsOpen: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      isDetailsOpen: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.state = { ...this.state, errorInfo };
    this.setState({ errorInfo });

    // Diagnostic logging
    const boundaryName = this.props.boundaryName || "ErrorBoundary";
    const pathname =
      typeof window !== "undefined" ? window.location.pathname : "unknown";
    const timestamp = new Date().toISOString();

    console.error(`[${boundaryName}] Uncaught runtime render error:`, {
      message: error.message,
      stack: error.stack,
      componentStack: errorInfo.componentStack,
      pathname,
      timestamp,
    });

    // Report to Lovable telemetry & preview hook
    reportLovableError(error, {
      boundary: boundaryName,
      componentStack: errorInfo.componentStack,
      pathname,
      timestamp,
    });

    this.props.onError?.(error, errorInfo);
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps) {
    // Automatically reset error boundary if resetKeys change (e.g. route navigation)
    if (this.state.hasError && this.props.resetKeys && prevProps.resetKeys) {
      const hasChanged = this.props.resetKeys.some(
        (key, index) => !Object.is(key, prevProps.resetKeys?.[index]),
      );
      if (hasChanged) {
        this.reset();
      }
    }
  }

  reset = () => {
    this.props.onReset?.();
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      isDetailsOpen: false,
    };
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      isDetailsOpen: false,
    });
  };

  copyDiagnostics = () => {
    const { error, errorInfo } = this.state;
    const boundaryName = this.props.boundaryName || "ErrorBoundary";
    const diagnostics = {
      boundary: boundaryName,
      message: error?.message,
      name: error?.name,
      stack: import.meta.env.DEV ? error?.stack : undefined,
      componentStack: import.meta.env.DEV
        ? errorInfo?.componentStack
        : undefined,
      url: typeof window !== "undefined" ? window.location.href : "unknown",
      userAgent:
        typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
      timestamp: new Date().toISOString(),
    };

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(JSON.stringify(diagnostics, null, 2))
        .then(() => toast.success("Diagnostic details copied to clipboard."))
        .catch(() => toast.error("Failed to copy diagnostics."));
    }
  };

  override render() {
    const { hasError, error, errorInfo, isDetailsOpen } = this.state;
    const { children, fallback } = this.props;

    if (!hasError || !error) {
      return children;
    }

    if (typeof fallback === "function") {
      return fallback({ error, reset: this.reset });
    }

    if (fallback) {
      return fallback;
    }

    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="error-boundary-fallback"
        className="my-6 mx-auto flex w-full max-w-2xl flex-col items-center justify-center rounded-md border border-destructive/30 bg-card p-6 shadow-xs sm:p-8 text-foreground"
      >
        <div className="flex size-12 items-center justify-center rounded-md bg-destructive/10 text-destructive-text mb-4">
          <AlertTriangle className="size-6" />
        </div>

        <h2 className="text-lg font-semibold tracking-tight text-foreground text-center">
          Something went wrong
        </h2>

        <p className="mt-2 text-center text-xs sm:text-sm text-muted-foreground max-w-md">
          An unexpected application error occurred while rendering this view.
          Your session and data are intact.
        </p>

        {/* Primary Action Buttons */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <Button
            variant="default"
            size="sm"
            onClick={this.reset}
            className="gap-1.5"
            data-testid="error-boundary-retry-button"
          >
            <RotateCcw className="size-3.5" />
            Try Again
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.location.reload();
              }
            }}
            className="gap-1.5"
          >
            <RefreshCw className="size-3.5" />
            Reload Page
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.location.href = "/home";
              }
            }}
            className="gap-1.5"
          >
            <Home className="size-3.5" />
            Go to Dashboard
          </Button>
        </div>

        {/* Collapsible Diagnostic Details */}
        <div className="mt-6 w-full border-t border-border pt-4">
          <button
            type="button"
            onClick={() => this.setState({ isDetailsOpen: !isDetailsOpen })}
            className="flex w-full items-center justify-between text-left text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              {isDetailsOpen ? (
                <ChevronDown className="size-3.5" />
              ) : (
                <ChevronRight className="size-3.5" />
              )}
              Technical Diagnostic Details
            </span>
            <span className="text-[11px] font-mono text-destructive-text/80 truncate max-w-[200px]">
              {error.name}: {error.message}
            </span>
          </button>

          {isDetailsOpen && (
            <div className="mt-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">
                  Timestamp: {new Date().toLocaleTimeString()}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={this.copyDiagnostics}
                  className="h-7 text-xs gap-1.5 px-2.5"
                >
                  <Copy className="size-3" />
                  Copy Diagnostics
                </Button>
              </div>

              <div className="overflow-x-auto rounded-md bg-muted/60 p-3 font-mono text-[11px] text-foreground space-y-2 border border-border">
                <div>
                  <span className="font-semibold text-destructive-text">
                    Error:{" "}
                  </span>
                  <span>{error.message}</span>
                </div>
                {import.meta.env.DEV && error.stack && (
                  <div>
                    <span className="font-semibold text-muted-foreground">
                      Stack Trace:
                    </span>
                    <pre className="mt-1 whitespace-pre-wrap text-[11px] leading-tight text-muted-foreground">
                      {error.stack}
                    </pre>
                  </div>
                )}
                {import.meta.env.DEV && errorInfo?.componentStack && (
                  <div>
                    <span className="font-semibold text-muted-foreground">
                      Component Stack:
                    </span>
                    <pre className="mt-1 whitespace-pre-wrap text-[11px] leading-tight text-muted-foreground">
                      {errorInfo.componentStack}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
}
