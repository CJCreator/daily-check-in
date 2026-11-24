import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface QueryErrorStateProps {
  error: unknown;
  refetch: () => unknown;
  className?: string | undefined;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong while loading this.";
}

export function QueryErrorState({
  error,
  refetch,
  className,
}: QueryErrorStateProps) {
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
        <p className="text-xs text-muted-foreground">{errorMessage(error)}</p>
      </div>
      <Button variant="outline" size="sm" onClick={() => void refetch()}>
        Try again
      </Button>
    </div>
  );
}

export default QueryErrorState;
