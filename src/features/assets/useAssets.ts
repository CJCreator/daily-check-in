import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  assignAsset,
  createAsset,
  getMyAssets,
  listAssets,
  recoverAsset,
  returnAsset,
  setAssetStatus,
} from "@/lib/assets.functions";
import { toastError } from "@/lib/friendly-error";

const REGISTER_KEY = ["assets"] as const;

export function useAssetRegister() {
  const fetchAssets = useServerFn(listAssets);
  return useQuery({
    queryKey: REGISTER_KEY,
    queryFn: () => fetchAssets(),
  });
}

export function useMyAssets() {
  const fetchMine = useServerFn(getMyAssets);
  return useQuery({
    queryKey: ["my-assets"],
    queryFn: () => fetchMine(),
  });
}

/** One mutation per register action; each refreshes the register and the offboarding clearances. */
export function useAssetActions() {
  const qc = useQueryClient();
  const create = useServerFn(createAsset);
  const assign = useServerFn(assignAsset);
  const giveBack = useServerFn(returnAsset);
  const recover = useServerFn(recoverAsset);
  const setStatus = useServerFn(setAssetStatus);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: REGISTER_KEY });
    void qc.invalidateQueries({ queryKey: ["offboarding-employees"] });
  };
  const onError = (e: unknown) => toastError(e, "That did not work.");
  const wrap = <T>(message: string) => ({
    onSuccess: (_: T) => {
      toast.success(message);
      refresh();
    },
    onError,
  });

  return {
    create: useMutation({
      mutationFn: create,
      ...wrap<unknown>("Asset added."),
    }),
    assign: useMutation({
      mutationFn: assign,
      ...wrap<unknown>("Asset assigned."),
    }),
    giveBack: useMutation({
      mutationFn: giveBack,
      ...wrap<unknown>("Return recorded."),
    }),
    recover: useMutation({
      mutationFn: recover,
      ...wrap<unknown>("Recovery recorded."),
    }),
    setStatus: useMutation({
      mutationFn: setStatus,
      ...wrap<unknown>("Status updated."),
    }),
  };
}
