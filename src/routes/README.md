# Routes

TanStack Start uses file-based routing. Every `.tsx` file in this directory defines a route. Do not create `src/pages/`, `src/routes/_app/index.tsx`, or `app/layout.tsx`. Those are Next.js or Remix conventions. The only root layout is `src/routes/__root.tsx`.

## Conventions

| File                     | URL                                                       |
| ------------------------ | --------------------------------------------------------- |
| `index.tsx`              | `/`                                                       |
| `about.tsx`              | `/about`                                                  |
| `users/index.tsx`        | `/users`                                                  |
| `users/$id.tsx`          | `/users/:id` (dynamic segment, bare `$`, no curly braces) |
| `posts/{-$category}.tsx` | `/posts/:category?` (optional segment)                    |
| `files/$.tsx`            | `/files/*` (splat route, read with `_splat`, never `*`)   |
| `_layout.tsx`            | layout route (renders children with `<Outlet />`)         |
| `__root.tsx`             | app shell that wraps every page; keep `<Outlet />`        |

`src/routeTree.gen.ts` is auto-generated. Do not edit it by hand.
