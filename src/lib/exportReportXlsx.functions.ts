import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { BulkSpec } from "@/lib/bulk-upload";

export interface ExportReportPayload {
  header: string[];
  dataRows: (string | number)[][];
  filename: string;
}

export const exportAttendanceReportXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ExportReportPayload) => input)
  .handler(async ({ data }) => {
    const { buildAttendanceReportXlsx } =
      await import("@/lib/exportReportXlsx.server");
    const base64 = await buildAttendanceReportXlsx(data.header, data.dataRows);
    return {
      base64,
      filename: data.filename,
    };
  });

export const downloadHolidaySampleXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { year: number }) => input)
  .handler(async ({ data }) => {
    const { buildHolidaySampleXlsx } =
      await import("@/lib/exportReportXlsx.server");
    const base64 = await buildHolidaySampleXlsx(data.year);
    return {
      base64,
      filename: `holidays_${data.year}_template.xlsx`,
    };
  });

export const downloadBulkTemplateXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { spec: BulkSpec; notes?: string[] }) => input)
  .handler(async ({ data }) => {
    const { buildBulkTemplateXlsx } =
      await import("@/lib/exportReportXlsx.server");
    const base64 = await buildBulkTemplateXlsx(data.spec, data.notes);
    return {
      base64,
      filename: data.spec.fileName,
    };
  });
