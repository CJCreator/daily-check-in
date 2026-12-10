import { cn } from "@/lib/utils";

interface FieldErrorProps {
  /** Pass the same value to the input's aria-describedby. */
  id: string;
  /** Nothing renders when this is empty. */
  children?: React.ReactNode;
  className?: string;
}

/** Small inline error under a form field. */
export function FieldError({ id, children, className }: FieldErrorProps) {
  if (!children) return null;
  return (
    <p
      id={id}
      role="alert"
      className={cn("text-xs text-destructive-text", className)}
    >
      {children}
    </p>
  );
}
