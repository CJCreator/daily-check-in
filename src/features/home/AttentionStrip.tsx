import { Link, type LinkProps } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";

import { getAttentionStrip } from "@/lib/attention.functions";
import { plural } from "@/lib/format";

const MAX_SHOWN = 3;

/**
 * Attention Strip: the HR and Admin Home summary of items needing action. Renders nothing for
 * anyone else (the server returns null) and nothing when every group is clear.
 */
export function AttentionStrip() {
  const { data } = useQuery({
    queryKey: ["attention-strip"],
    queryFn: () => getAttentionStrip(),
    staleTime: 60_000,
  });

  if (!data) return null;
  const groups = data.groups.filter((g) => g.items.length > 0);
  if (groups.length === 0) return null;

  return (
    <section
      aria-label="Needs attention"
      className="space-y-2 rounded-md border bg-card p-3"
    >
      <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
        <AlertTriangle className="size-4" aria-hidden="true" />
        Needs attention
      </h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {groups.map((g) => (
          <li key={g.key} className="rounded-md border p-2 text-xs">
            <Link
              to={g.href as NonNullable<LinkProps["to"]>}
              className="flex min-h-[44px] items-center justify-between gap-2 font-medium text-foreground hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span>{g.title}</span>
              <span className="rounded-sm bg-foreground px-1.5 tabular-nums text-background">
                <span aria-hidden="true">{g.items.length}</span>
                <span className="sr-only">
                  {plural(g.items.length, "item")} to review
                </span>
              </span>
            </Link>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {g.items.slice(0, MAX_SHOWN).map((i) => (
                <li key={i.id}>
                  {i.label}
                  {i.detail ? `: ${i.detail}` : ""}
                </li>
              ))}
              {g.items.length > MAX_SHOWN && (
                <li>and {g.items.length - MAX_SHOWN} more</li>
              )}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
