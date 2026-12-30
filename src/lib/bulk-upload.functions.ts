/**
 * Server entry points for spreadsheet uploads. The browser sends the
 * picked file as base64; the server validates the size, parses it with the
 * exceljs reader and returns rows. Nothing in the browser parses the file.
 */

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { readUploadRequest } from "@/lib/bulk-upload";

export const parseBulkUploadFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(readUploadRequest)
  .handler(async ({ data, context }) => {
    const {
      assertMayUpload,
      decodeUploadPayload,
      parseBulkWorkbook,
      specForKey,
    } = await import("@/lib/bulk-upload.server");
    await assertMayUpload(context.supabase, context.userId, data.specKey);
    const spec = specForKey(data.specKey);
    return parseBulkWorkbook(decodeUploadPayload(data.contentBase64), spec);
  });

export const parseHolidayUploadFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(readUploadRequest)
  .handler(async ({ data, context }) => {
    const { assertMayUpload, decodeUploadPayload, parseHeaderedWorkbook } =
      await import("@/lib/bulk-upload.server");
    await assertMayUpload(context.supabase, context.userId, "holidays");
    const { SHEET_ROW_KEY } = await import("@/lib/holidays-import");
    return parseHeaderedWorkbook(
      decodeUploadPayload(data.contentBase64),
      undefined,
      SHEET_ROW_KEY,
    );
  });
