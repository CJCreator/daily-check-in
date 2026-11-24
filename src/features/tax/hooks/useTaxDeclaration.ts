import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { saveTaxDeclaration } from "@/lib/tax.functions";
import type { DeclarationFields } from "@/lib/tax-declarations";
import { queryKeys } from "@/lib/queryKeys";

export function useSaveTaxDeclaration(financialYear: string) {
  const save = useServerFn(saveTaxDeclaration);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (declaration: DeclarationFields) =>
      save({ data: { financialYear, declaration } }),
    onSuccess: () => {
      toast.success("Tax declaration saved");
      void queryClient.invalidateQueries({
        queryKey: queryKeys.taxDeclaration(),
      });
    },
    onError: (e: unknown) =>
      toast.error(
        e instanceof Error ? e.message : "Could not save the declaration.",
      ),
  });
}
