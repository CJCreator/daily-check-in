/**
 * Server entry points for spreadsheet uploads (REM-017). The browser sends the
 * picked file as base64; the server validates the size, parses it with the
 * exceljs reader and returns rows. Nothing in the browser parses the file.
 */

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { readUploadRequest } from "@/lib/bulk-upload";
import { requirePermission } from "@/lib/authz.server";

/** Parses a filled employee or salary template against its registered spec. */
export const parseBulkUploadFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(readUploadRequest)
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "people.edit",
      "Only HR Admins can perform this action.",
    );
    const { decodeUploadPayload, parseBulkWorkbook, specForKey } =
      await import("@/lib/bulk-upload.server");
    const spec = specForKey(data.specKey);
    return parseBulkWorkbook(decodeUploadPayload(data.contentBase64), spec);
  });

/** Parses a holidays workbook, returning rows keyed by the file's own headings. */
export const parseHolidayUploadFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(readUploadRequest)
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR Admins can perform this action.",
    );
    const { decodeUploadPayload, parseHeaderedWorkbook } =
      await import("@/lib/bulk-upload.server");
    return parseHeaderedWorkbook(decodeUploadPayload(data.contentBase64));
  });
