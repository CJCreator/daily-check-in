import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface ExportGridPayload {
  header: string[];
  dataRows: (string | number)[][];
  filename: string;
}

export const exportPayrollRegisterXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ExportGridPayload) => input)
  .handler(async ({ data }) => {
    const { buildPayrollRegisterXlsx } =
      await import("@/lib/exportPayrollXlsx.server");
    const base64 = await buildPayrollRegisterXlsx(data.header, data.dataRows);
    return {
      base64,
      filename: data.filename,
    };
  });

export const exportBankPayoutBatchXlsxFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ExportGridPayload) => input)
  .handler(async ({ data }) => {
    const { buildBankPayoutBatchXlsx } =
      await import("@/lib/exportPayrollXlsx.server");
    const base64 = await buildBankPayoutBatchXlsx(data.header, data.dataRows);
    return {
      base64,
      filename: data.filename,
    };
  });
