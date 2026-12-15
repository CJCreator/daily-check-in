import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { QueryErrorState } from "@/components/QueryErrorState";
import { meQuery } from "@/lib/data";
import { getSettingsHub } from "@/lib/nav";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings — CheckInDaily" },
      {
        name: "description",
        content:
          "Every setup and admin page you can open, grouped by what it controls.",
      },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { data: me, isPending, isError, error, refetch } = useQuery(meQuery);
  const groups = getSettingsHub(me?.roles ?? []);

  return (
    <AppShell title="Settings">
      {isPending ? null : isError ? (
        <QueryErrorState error={error} refetch={refetch} />
      ) : groups.length === 0 ? (
        <AccessDenied
          title="No settings to show"
          reason="Your role doesn't include any setup pages."
          homeTo="/home"
        />
      ) : (
        <div className="space-y-8">
          <p className="text-sm text-muted-foreground">
            Setup and admin pages you can open, grouped by what they control.
          </p>
          {groups.map((group) => (
            <section key={group.id} aria-labelledby={`settings-${group.id}`}>
              <h2
                id={`settings-${group.id}`}
                className="mb-3 text-sm font-semibold text-foreground"
              >
                {group.label}
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {group.items.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      className="block h-full rounded-md border border-border bg-card p-4 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="block text-sm font-medium text-foreground">
                        {item.label}
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {item.description}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </AppShell>
  );
}
