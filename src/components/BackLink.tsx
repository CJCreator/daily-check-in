import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

/** "Back to X" button for sub-pages that are reached from another screen. */
export function BackLink({
  to,
  label,
}: {
  to: NonNullable<LinkProps["to"]>;
  /** Name of the page it goes back to, e.g. "Employees". */
  label: string;
}) {
  return (
    <Button variant="outline" size="sm" asChild>
      <Link to={to}>
        <ArrowLeft className="mr-1.5 size-4" aria-hidden="true" /> Back to{" "}
        {label}
      </Link>
    </Button>
  );
}
