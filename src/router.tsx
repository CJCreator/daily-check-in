import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000,
        gcTime: 10 * 60 * 1000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Route components are code-split, so a click would otherwise wait for the
    // destination chunk to download. "intent" warms the chunk on hover/focus
    // (after a 50ms delay) while `_authenticated`'s beforeLoad resolves from the
    // QueryClient cache, so navigation paints immediately.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  return router;
};
