import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { DECISION_MESSAGE } from "@/lib/reimbursements";
import {
  claimReceiptUrl,
  decideClaim,
  getClaimRules,
  listAllClaims,
  listClaimsToApprove,
  listMyClaims,
  listReimbursementCategories,
  saveClaimRules,
  submitClaim,
  withdrawClaim,
} from "@/lib/reimbursements.functions";
import { queryKeys } from "@/lib/queryKeys";

/** Under the "reimbursements" prefix, so every claim refresh also refreshes the rules. */
const CLAIM_RULES_KEY = [...queryKeys.reimbursements(), "rules"] as const;

export const claimRulesQuery = queryOptions({
  queryKey: CLAIM_RULES_KEY,
  queryFn: () => getClaimRules(),
});

/** HR: save the per-category caps, taxable flags and the extra-approval amount. */
export function useSaveClaimRules() {
  const qc = useQueryClient();
  const save = useServerFn(saveClaimRules);
  return useMutation({
    mutationFn: save,
    onSuccess: () => {
      toast.success("Claim rules saved.");
      void qc.invalidateQueries({ queryKey: CLAIM_RULES_KEY });
      void qc.invalidateQueries({
        queryKey: queryKeys.reimbursements.categories(),
      });
    },
    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Something went wrong."),
  });
}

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
      onSuccess: (result) => {
        toast.success(
          result.needsSecondApproval
            ? "Claim submitted. It needs two approvals because of its amount."
            : "Claim submitted.",
        );
        refresh();
        void qc.invalidateQueries({ queryKey: queryKeys.documents.mine() });
      },
      onError: fail,
    }),
    decide: useMutation({
      mutationFn: decide,
      onSuccess: (result) => {
        toast.success(DECISION_MESSAGE[result.status]);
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
