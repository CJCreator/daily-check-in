import { createFileRoute } from "@tanstack/react-router";

/**
 * Secure Document Link (CONTEXT.md). Public: a former employee has no sign-in.
 *
 * GET  shows a confirm page. The token sits in the URL fragment, which browsers never send to the
 *      server, so it never reaches request logs. GET never uses the link, so mail scanners that
 *      open links in advance cannot burn it.
 * POST receives the token in the form body, checks it and, if it is still good, uses it up and
 *      lists the files as short-lived signed download links.
 *
 * Every refusal is the same page and status, so nobody can tell whether a link ever existed.
 * Nothing about the request (token, IP, person) is logged here. All logic lives in
 * src/lib/secure-document-link.server.ts.
 */

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, max-age=0",
  pragma: "no-cache",
  "x-robots-tag": "noindex, nofollow",
};

/** Largest form body accepted. A token field is about 50 bytes. */
const MAX_BODY_BYTES = 2048;

async function readToken(request: Request): Promise<string | null> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return null;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return null;
    return new URLSearchParams(text).get("token");
  } catch {
    return null;
  }
}

// The cast stands in until routeTree.gen.ts lists this route (the router plugin adds it on the
// next `vite dev` or `vite build`); after that it can be dropped.
export const Route = createFileRoute("/api/public/document-link" as any)({
  server: {
    handlers: {
      GET: async () => {
        const { renderConfirmPage } =
          await import("@/lib/secure-document-link.server");
        return new Response(renderConfirmPage(), {
          status: 200,
          headers: HTML_HEADERS,
        });
      },
      POST: async ({ request }: { request: Request }) => {
        const {
          isWellFormedToken,
          redeemSecureDocumentLink,
          renderFilesPage,
          renderRefusedPage,
        } = await import("@/lib/secure-document-link.server");
        const refused = () =>
          new Response(renderRefusedPage(), {
            status: 410,
            headers: HTML_HEADERS,
          });

        const token = await readToken(request);
        // Cheap format check first: junk never reaches the database.
        if (!isWellFormedToken(token)) return refused();

        let result;
        try {
          const { admin } = await import("@/lib/server-utils.server");
          result = await redeemSecureDocumentLink(await admin(), token);
        } catch {
          return refused();
        }
        if (!result.ok) return refused();
        return new Response(renderFilesPage(result), {
          status: 200,
          headers: HTML_HEADERS,
        });
      },
    },
  },
});
