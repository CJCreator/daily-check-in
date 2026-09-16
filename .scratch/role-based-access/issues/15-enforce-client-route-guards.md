# Enforce client route guards in TanStack Router

Type: task
Status: resolved
Blocked by: none

## Question

How should client-side route guards using `canReachPath` be integrated into TanStack Router (`src/routes/_authenticated/route.tsx` or per-route `beforeLoad`) to immediately redirect unauthorized roles to `/home` before sensitive page layouts and queries execute?

## Answer

### Specification & Resolution

1. **Router Integration**:
   - In `src/routes/_authenticated/route.tsx`, load user roles during `beforeLoad` or within the root context:
     ```ts
     beforeLoad: async ({ location }) => {
       const { data, error } = await supabase.auth.getUser();
       if (error || !data.user) throw redirect({ to: "/auth" });

       // Load user roles
       const { data: roleRows } = await supabase
         .from("user_roles")
         .select("role")
         .eq("user_id", data.user.id);
       const roles = (roleRows?.map((r) => r.role) ?? ["employee"]) as Role[];

       // Validate requested path against canReachPath
       const pathname = location.pathname as NavPath;
       if (!canReachPath(roles, pathname)) {
         throw redirect({ to: "/home" });
       }

       return { user: data.user, roles };
     };
     ```
2. **Impact & Security Synergy**:
   - Unauthorized users attempting to deep-link to `/payroll-runs`, `/chains`, `/codes`, or `/salary-rules` are immediately redirected to `/home` before child components render or client queries fire.
   - Eliminates layout flicker, redundant network round-trips, and dead code in `src/lib/nav.ts`.
