import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Secure Document Link (CONTEXT.md): HR issues, revokes and lists one-time links so a former
 * employee can download their own documents after the alumni window. The HR check and the actor
 * (always the signed-in user, never the request) live in secure-document-link.server.ts.
 */

export const issueSecureDocumentLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      employeeId: string;
      documents: unknown;
      expiresInDays?: unknown;
    }) => {
      if (!input?.employeeId) throw new Error("Choose the former employee.");
      return {
        employeeId: String(input.employeeId),
        documents: input.documents,
        expiresInDays: input.expiresInDays,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { issueSecureDocumentLinkAsHr } = await import(
      "@/lib/secure-document-link.server"
    );
    return issueSecureDocumentLinkAsHr(
      { supabase: context.supabase, userId: context.userId },
      data,
    );
  });

export const revokeSecureDocumentLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { linkId: string; reason?: string | null }) => {
    if (!input?.linkId) throw new Error("Choose the link to cancel.");
    return {
      linkId: String(input.linkId),
      reason: input.reason ? String(input.reason).trim() : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { revokeSecureDocumentLinkAsHr } = await import(
      "@/lib/secure-document-link.server"
    );
    return revokeSecureDocumentLinkAsHr(
      { supabase: context.supabase, userId: context.userId },
      data,
    );
  });

export const listSecureDocumentLinks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string }) => {
    if (!input?.employeeId) throw new Error("Choose the former employee.");
    return { employeeId: String(input.employeeId) };
  })
  .handler(async ({ data, context }) => {
    const { listSecureDocumentLinksAsHr } = await import(
      "@/lib/secure-document-link.server"
    );
    return listSecureDocumentLinksAsHr(
      { supabase: context.supabase, userId: context.userId },
      data.employeeId,
    );
  });
