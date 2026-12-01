import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { codesQuery } from "@/lib/attendance.queries";
import {
  getOptionalHolidayCode,
  setOptionalHolidayCode,
} from "@/lib/holidays.functions";

/**
 * HR picks which leave type optional-holiday claims use. Until one is chosen,
 * employees cannot claim optional holidays.
 */
export function OptionalHolidayCodeSetting() {
  const queryClient = useQueryClient();
  const getFn = useServerFn(getOptionalHolidayCode);
  const setFn = useServerFn(setOptionalHolidayCode);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data } = useQuery({
    queryKey: ["optional-holiday-code"],
    queryFn: () => getFn(),
  });

  const save = useMutation({
    mutationFn: (codeId: string) => setFn({ data: { codeId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["optional-holiday-code"] });
      toast.success("Optional holiday leave type saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const options = codes.filter((c) => c.requires_approval && !c.archived);

  return (
    <div className="space-y-1">
      <Label className="text-xs">Leave type used for optional holidays</Label>
      <Select
        value={data?.codeId ?? ""}
        onValueChange={(v) => save.mutate(v)}
        disabled={save.isPending}
      >
        <SelectTrigger className="h-8 w-64 text-xs">
          <SelectValue placeholder="Not chosen yet" />
        </SelectTrigger>
        <SelectContent>
          {options.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.label} ({c.short_code})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!data?.codeId && (
        <p className="text-xs text-destructive">
          Employees cannot claim optional holidays until you choose one.
        </p>
      )}
    </div>
  );
}
