import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { downloadForm16 } from "@/lib/tax.functions";

/** Downloads Form 16 for a financial year. HR passes an employeeId; an employee passes nothing. */
export function useForm16Download() {
  const run = useServerFn(downloadForm16);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  async function download(financialYear: string, employeeId?: string) {
    setBusyKey(`${employeeId ?? "me"}:${financialYear}`);
    try {
      const { fileName, base64 } = await run({
        data: { financialYear, employeeId: employeeId ?? null },
      });
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "application/pdf" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Form 16 for ${financialYear} downloaded`);
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not download Form 16.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  return { download, busyKey };
}
