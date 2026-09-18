import { cn } from "@/lib/utils";

interface DataTableFrameProps {
  className?: string;
  children: React.ReactNode;
}

/**
 * Responsive wrapper for all data tables in the app.
 * Provides horizontal scroll containment so tables never cause page-level overflow
 * at any viewport width. Use this as the direct parent of every <Table> component.
 *
 * Applied to: employees, offboarding, requests, codes, holidays, chains,
 * onboard, settings/organization, my-payslips (9 pages per redesign audit).
 */
export function DataTableFrame({ children, className }: DataTableFrameProps) {
  return (
    <div className={cn("w-full overflow-x-auto", className)}>
      {children}
    </div>
  );
}
