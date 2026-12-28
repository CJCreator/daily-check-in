import * as React from "react";
import { cn } from "@/lib/utils";

const Panel = ({ className, ref, ...props }: React.ComponentProps<"div">) => (
  <div
    ref={ref}
    className={cn(
      "rounded-lg border border-border bg-card text-card-foreground shadow-xs",
      className,
    )}
    {...props}
  />
);
Panel.displayName = "Panel";

const PanelHeader = ({
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    ref={ref}
    className={cn("flex items-center justify-between gap-2 p-4", className)}
    {...props}
  />
);
PanelHeader.displayName = "PanelHeader";

const PanelTitle = ({
  className,
  ref,
  ...props
}: React.ComponentProps<"h3">) => (
  <h3
    ref={ref}
    className={cn("text-section leading-tight text-foreground", className)}
    {...props}
  />
);
PanelTitle.displayName = "PanelTitle";

const PanelDescription = ({
  className,
  ref,
  ...props
}: React.ComponentProps<"p">) => (
  <p
    ref={ref}
    className={cn("text-xs text-muted-foreground", className)}
    {...props}
  />
);
PanelDescription.displayName = "PanelDescription";

const PanelContent = ({
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) => (
  <div ref={ref} className={cn("p-4 pt-0", className)} {...props} />
);
PanelContent.displayName = "PanelContent";

const PanelFooter = ({
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    ref={ref}
    className={cn(
      "flex items-center justify-between gap-2 border-t border-border/50 p-4",
      className,
    )}
    {...props}
  />
);
PanelFooter.displayName = "PanelFooter";

export {
  Panel,
  PanelHeader,
  PanelTitle,
  PanelDescription,
  PanelContent,
  PanelFooter,
};
