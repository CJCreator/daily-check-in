import { QueryState } from "@/components/QueryState";
import { isOpenAssignment } from "@/lib/assets";
import { formatDateIst } from "@/lib/format";

import { useMyAssets } from "./useAssets";

/** Read-only list of the signed-in employee's company assets. */
export function MyAssetsSection() {
  const query = useMyAssets();
  return (
    <section className="rounded-md border bg-card text-card-foreground md:col-span-2">
      <header className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold">My assets</h2>
      </header>
      <QueryState
        query={query}
        empty={{
          heading: "No company assets",
          subtext: "Assets assigned to you will be listed here.",
        }}
        loadingMessage="Loading your assets"
        className="py-6"
      >
        {(rows) => (
          <ul className="divide-y">
            {rows.map((a) => (
              <li
                key={a.id}
                className="flex items-start justify-between gap-6 px-4 py-3 text-sm"
              >
                <span>
                  <span className="font-medium">{a.asset_name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {a.asset_tag}
                  </span>
                </span>
                <span className="text-right text-xs text-muted-foreground">
                  {isOpenAssignment(a)
                    ? `Assigned ${formatDateIst(a.assigned_on)}`
                    : a.recovered_on
                      ? `Recovered ${formatDateIst(a.recovered_on)}`
                      : `Returned ${formatDateIst(a.returned_on)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}
