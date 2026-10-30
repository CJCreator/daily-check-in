import { createFileRoute, redirect } from "@tanstack/react-router";

import { meQuery } from "@/lib/data";

// Internal app: there is no public landing page. `/` sends signed-in users to
// /home and everyone else to /auth. Auth lives in client storage, so this runs
// on the client only.
export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    throw redirect({ to: me ? "/home" : "/auth", replace: true });
  },
});
