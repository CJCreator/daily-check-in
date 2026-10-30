import { createFileRoute } from "@tanstack/react-router";

import { AppShell } from "@/components/AppShell";
import { AssetRegister } from "@/features/assets/AssetRegister";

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
  return (
    <AppShell title="Assets">
      <AssetRegister />
    </AppShell>
  );
}
