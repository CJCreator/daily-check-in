import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/AccessDenied";
import { AppShell } from "@/components/AppShell";
import { AssetRegister } from "@/features/assets/AssetRegister";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/assets")({
  head: () => ({
    meta: [
      { title: "Assets — CheckInDaily" },
      {
        name: "description",
        content:
          "Company asset register: add assets, assign them to employees and record returns.",
      },
    ],
  }),
  component: AssetsPage,
});

function AssetsPage() {
  const { data: me } = useQuery(meQuery);
  if (me && !holdsAtLeast(me.roles, "assets.manage", "org")) {
    return (
      <AppShell title="Assets">
        <AccessDenied reason="Only HR can manage company assets." />
      </AppShell>
    );
  }
  return (
    <AppShell title="Assets">
      <AssetRegister />
    </AppShell>
  );
}
