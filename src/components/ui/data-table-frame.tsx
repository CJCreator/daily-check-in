import { cn } from "@/lib/utils";

interface DataTableFrameProps {
  className?: string;
  children: React.ReactNode;
  label?: string;
}

/**
 * Responsive wrapper for all data tables in the app.
 * Provides horizontal scroll containment so tables never cause page-level overflow
 * at any viewport width. Use this as the direct parent of every <Table> component.
 *
 * Applied to: employees, offboarding, requests, codes, holidays, chains,
 * onboard, settings/organization, my-payslips (9 pages per redesign audit).
 *
 * F72/F83: the scroll region itself needs to be a keyboard-focusable
 * `region` (axe `scrollable-region-focusable`) — a mouse-only scrollbar
 * leaves keyboard users unable to reach clipped columns.
 */
export function DataTableFrame({
  children,
  className,
  label = "Table data, scroll horizontally for more columns",
}: DataTableFrameProps) {
  return (
    <div
      className={cn("w-full overflow-x-auto", className)}
      tabIndex={0}
      role="region"
      aria-label={label}
    >
      {children}
    </div>
  );
}
