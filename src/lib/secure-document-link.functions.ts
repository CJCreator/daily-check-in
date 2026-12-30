/**
 * HR's side of Secure Document Links: choose documents, create, list and revoke. The permission
 * check (people.offboard) and the actor live in the `...AsHr` entry points.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fields, parseInput } from "@/lib/validation";

const forEmployee = parseInput(
  z.object({ employeeId: fields.id("Employee ID") }),
);

export const getDocumentLinkPanel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(forEmployee)
  .handler(async ({ data, context }) => {
    const links = await import("@/lib/secure-document-link.server");
    const documents = await links.listShareableDocumentsAsHr(
      context,
      data.employeeId,
    );
    const listed = await links.listSecureDocumentLinksAsHr(
      context,
      data.employeeId,
    );
    return { documents, ...listed };
  });

export const createDocumentLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee ID"),
        documents: z
          .array(
            z.object({
              kind: z.enum(["payslip", "letter", "form16"]),
              id: z.string().optional(),
              financialYear: z.string().optional(),
            }),
          )
          .min(1, "Choose at least one document to share."),
        expiresInDays: z.number().optional(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const { issueSecureDocumentLinkAsHr } =
      await import("@/lib/secure-document-link.server");
    return issueSecureDocumentLinkAsHr(context, data);
  });

export const revokeDocumentLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ linkId: fields.id("Link ID") })))
  .handler(async ({ data, context }) => {
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const { revokeSecureDocumentLinkAsHr } =
      await import("@/lib/secure-document-link.server");
    return revokeSecureDocumentLinkAsHr(context, data);
  });
