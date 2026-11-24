import type { ReactNode } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import type { LucideIcon } from "lucide-react";

export interface QueryEmptyStateProps {
  empty: {
    icon?: LucideIcon;
    heading: string;
    subtext?: string;
    action?: ReactNode;
  };
  className?: string | undefined;
}

export function QueryEmptyState({ empty, className }: QueryEmptyStateProps) {
  return <EmptyState {...empty} {...(className ? { className } : {})} />;
}

export default QueryEmptyState;
