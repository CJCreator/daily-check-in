import { Link, type LinkProps } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { getAttentionStrip } from "@/lib/attention.functions";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";

const MAX_SHOWN = 3;

/** Number of groups the server always returns, so the loading state has the final shape. */
const GROUP_COUNT = 4;

const TILE = "surface flex min-h-32 min-w-0 flex-col p-4";

/**
 * Attention Strip: the HR and Admin Home summary of items needing action. The caller shows it only
 * to people who can use it; the server also returns null for anyone else. Every group keeps a tile
 * of the same height, clear or not, so the page below never moves when the counts arrive.
 */
export function AttentionStrip() {
  const { data, isPending } = useQuery({
    queryKey: ["attention-strip"],
    queryFn: () => getAttentionStrip(),
    staleTime: 60_000,
  });

  if (!isPending && !data) return null;

  return (
    <section aria-label="Needs attention" aria-busy={isPending}>
      <h2 className="mb-3 text-section">Needs attention</h2>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!data
          ? Array.from({ length: GROUP_COUNT }, (_, i) => (
              <li key={i} className={cn(TILE, "gap-2")}>
                <span className="h-4 w-3/4 rounded-sm bg-muted motion-safe:animate-pulse" />
                <span className="h-7 w-10 rounded-sm bg-muted motion-safe:animate-pulse" />
              </li>
            ))
          : data.groups.map((g) => {
              const count = g.items.length;
              const shown = g.items
                .slice(0, MAX_SHOWN)
                .map((i) => (i.detail ? `${i.label}: ${i.detail}` : i.label))
                .join(", ");
              const more =
                count > MAX_SHOWN ? ` and ${count - MAX_SHOWN} more` : "";
              return (
                <li
                  key={g.key}
                  className={cn(
                    TILE,
                    "relative transition-colors duration-150 hover:border-primary/40",
                  )}
                >
                  <Link
                    to={g.href as NonNullable<LinkProps["to"]>}
                    // The whole tile is the target; the name stays short.
                    className="line-clamp-2 text-xs font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  >
                    {g.title}
                    <span className="sr-only">
                      , {plural(g.items.length, "item")} to review
                    </span>
                  </Link>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-auto text-2xl font-semibold tabular-nums",
                      count === 0 && "text-muted-foreground",
                    )}
                  >
                    {g.available ? count : "–"}
                  </span>
                  <span
                    className="truncate text-xs text-muted-foreground"
                    title={shown + more || undefined}
                  >
                    {!g.available
                      ? "Not available yet"
                      : count === 0
                        ? "All clear"
                        : shown + more}
                  </span>
                </li>
              );
            })}
      </ul>
    </section>
  );
}
