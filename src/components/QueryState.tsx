import * as React from "react";
import { AlertTriangle } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingState } from "@/components/ui/loading-state";

/** The slice of a TanStack Query result that QueryState reads. */
export interface QueryLike<T> {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

interface QueryStateProps<T> {
  query: QueryLike<T>;
  /** Decides whether loaded data counts as empty. Defaults to an empty array or nullish. */
  isEmpty?: (data: T) => boolean;
  /** Shown instead of the children when the data is empty. Omit to render children for empty data. */
  empty?: {
    icon?: LucideIcon;
    heading: string;
    subtext?: string;
    action?: React.ReactNode;
  };
  loadingMessage?: string;
  className?: string;
  children: (data: T) => React.ReactNode;
}

function defaultIsEmpty(data: unknown): boolean {
  return data == null || (Array.isArray(data) && data.length === 0);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong while loading this.";
}

/**
 * One wrapper for loading, error and empty so a screen never shows "All caught up" or an empty
 * table while data is still loading or after a failure.
 */
export function QueryState<T>({
  query,
  isEmpty = defaultIsEmpty,
  empty,
  loadingMessage,
  className,
  children,
}: QueryStateProps<T>) {
  if (query.isPending) {
    return (
      <LoadingState
        {...(loadingMessage ? { message: loadingMessage } : {})}
        {...(className ? { className } : {})}
      />
    );
  }
  if (query.isError) {
    return (
      <div
        role="alert"
        className={`flex flex-col items-center justify-center gap-3 py-16 text-center ${className ?? ""}`}
      >
        <AlertTriangle
          className="size-8 text-destructive-text"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            Couldn't load this
          </p>
          <p className="text-xs text-muted-foreground">
            {errorMessage(query.error)}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }
  const data = query.data as T;
  if (empty && isEmpty(data)) {
    return <EmptyState {...empty} {...(className ? { className } : {})} />;
  }
  return <>{children(data)}</>;
}
