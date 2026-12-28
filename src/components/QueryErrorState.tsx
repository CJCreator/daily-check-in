import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { friendlyError } from "@/lib/friendly-error";

interface QueryErrorStateProps {
  error: unknown;
  refetch: () => unknown;
  className?: string | undefined;
}

export function QueryErrorState({
  error,
  refetch,
  className,
}: QueryErrorStateProps) {
  const { message, details } = friendlyError(
    error,
    "Something went wrong while loading this.",
  );
  return (
    <div
      role="alert"
      className={cn(
        "flex min-h-48 flex-col items-center justify-center gap-3 px-4 py-8 text-center",
        className,
      )}
    >
      <AlertTriangle
        className="size-8 text-destructive-text"
        aria-hidden="true"
      />
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">
          Couldn't load this
        </p>
        <p className="text-xs text-muted-foreground">{message}</p>
        {details ? (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer underline-offset-2 hover:underline">
              Details
            </summary>
            <p className="mt-1 break-words">{details}</p>
          </details>
        ) : null}
      </div>
      <Button variant="outline" size="sm" onClick={() => void refetch()}>
        Try again
      </Button>
    </div>
  );
}

export default QueryErrorState;
