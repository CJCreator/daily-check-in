import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  claimReceiptUrl,
  decideClaim,
  listAllClaims,
  listClaimsToApprove,
  listMyClaims,
  listReimbursementCategories,
  submitClaim,
  withdrawClaim,
} from "@/lib/reimbursements.functions";
import { queryKeys } from "@/lib/queryKeys";

export const claimCategoriesQuery = queryOptions({
  queryKey: queryKeys.reimbursements.categories(),
  queryFn: () => listReimbursementCategories(),
});

export const myClaimsQuery = queryOptions({
  queryKey: queryKeys.reimbursements.mine(),
  queryFn: () => listMyClaims(),
});

export const claimsToApproveQuery = queryOptions({
  queryKey: queryKeys.reimbursements.toApprove(),
  queryFn: () => listClaimsToApprove(),
});

export const allClaimsQuery = (filters: {
  status: string | null;
  employeeId: string | null;
}) =>
  queryOptions({
    queryKey: queryKeys.reimbursements.all(filters.status, filters.employeeId),
    queryFn: () => listAllClaims({ data: filters }),
  });

/** Opens a claim's receipt through a 60-second signed link. */
export function useOpenReceipt() {
  const getUrl = useServerFn(claimReceiptUrl);
  return async (claimId: string) => {
    try {
      const { url } = await getUrl({ data: { claimId } });
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not open the receipt.",
      );
    }
  };
}

export function useClaimMutations() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.reimbursements.all() });
  };
  const fail = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Something went wrong.");

  const submit = useServerFn(submitClaim);
  const decide = useServerFn(decideClaim);
  const withdraw = useServerFn(withdrawClaim);

  return {
    submit: useMutation({
      mutationFn: submit,
      onSuccess: () => {
        toast.success("Claim submitted.");
        refresh();
        void qc.invalidateQueries({ queryKey: queryKeys.documents.mine() });
      },
      onError: fail,
    }),
    decide: useMutation({
      mutationFn: decide,
      onSuccess: (result) => {
        toast.success(
          result.status === "approved" ? "Claim approved." : "Claim rejected.",
        );
        refresh();
      },
      onError: fail,
    }),
    withdraw: useMutation({
      mutationFn: withdraw,
      onSuccess: () => {
        toast.success("Claim withdrawn.");
        refresh();
      },
      onError: fail,
    }),
  };
}
