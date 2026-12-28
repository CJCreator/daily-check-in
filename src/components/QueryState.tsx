import * as React from "react";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

const QueryErrorState = React.lazy(() => import("./QueryErrorState"));
const QueryEmptyState = React.lazy(() => import("./QueryEmptyState"));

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
    action?: ReactNode;
  };
  loadingMessage?: string | undefined;
  className?: string | undefined;
  children: (data: T) => React.ReactNode;
}

function defaultIsEmpty(data: unknown): boolean {
  return data == null || (Array.isArray(data) && data.length === 0);
}

function DefaultLoadingFallback(props: {
  message?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex min-h-48 items-center justify-center gap-2 py-8 text-sm text-muted-foreground",
        props.className,
      )}
    >
      <span
        className="size-4 animate-spin rounded-full border-2 border-border border-t-foreground"
        aria-hidden="true"
      />
      {props.message ?? "Loading…"}
    </div>
  );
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
      <DefaultLoadingFallback message={loadingMessage} className={className} />
    );
  }
  if (query.isError) {
    return (
      <React.Suspense
        fallback={
          <DefaultLoadingFallback message="Loading…" className={className} />
        }
      >
        <QueryErrorState
          error={query.error}
          refetch={query.refetch}
          className={className}
        />
      </React.Suspense>
    );
  }
  const data = query.data as T;
  if (empty && isEmpty(data)) {
    return (
      <React.Suspense
        fallback={
          <DefaultLoadingFallback message="Loading…" className={className} />
        }
      >
        <QueryEmptyState empty={empty} className={className} />
      </React.Suspense>
    );
  }
  return <>{children(data)}</>;
}
