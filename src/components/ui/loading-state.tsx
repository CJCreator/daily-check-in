import * as React from "react";
import { cn } from "@/lib/utils";

interface LoadingStateProps {
  message?: string;
  className?: string;
}

export function LoadingState({
  message = "Loading…",
  className,
}: LoadingStateProps) {
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground",
        className,
      )}
    >
      <span
        className="size-4 animate-spin rounded-full border-2 border-border border-t-foreground"
        aria-hidden="true"
      />
      {message}
    </div>
  );
}
