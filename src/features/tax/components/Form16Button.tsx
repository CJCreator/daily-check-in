import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useForm16Download } from "../hooks/useForm16Download";

interface Props {
  financialYear: string;
  /** HR only: download for this employee instead of the signed-in person. */
  employeeId?: string;
  label?: string;
}

export function Form16Button({ financialYear, employeeId, label }: Props) {
  const { download, busyKey } = useForm16Download();
  const busy = busyKey === `${employeeId ?? "me"}:${financialYear}`;
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busyKey !== null}
      onClick={() => download(financialYear, employeeId)}
      className="h-7 cursor-pointer gap-1 text-xs"
    >
      <Download className="size-3" />
      {busy
        ? "Preparing..."
        : (label ?? `Form 16 working paper (${financialYear})`)}
    </Button>
  );
}
