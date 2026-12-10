import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  issueHrLetter,
  issuedLetterDownloadUrl,
  listIssuedLetters,
  listLetterTemplates,
  previewLetter,
  updateLetterTemplate,
} from "@/lib/letters.functions";
import { toastError } from "@/lib/friendly-error";
import type { LetterType } from "@/lib/letters";

type LetterRequest = {
  employeeId: string;
  type: LetterType;
  designation: string;
};

export const letterTemplatesQuery = queryOptions({
  queryKey: ["letter-templates"],
  queryFn: () => listLetterTemplates(),
});

export const issuedLettersQuery = queryOptions({
  queryKey: ["issued-letters"],
  queryFn: () => listIssuedLetters(),
});

const fail = (e: unknown) => toastError(e, "That did not work.");

/** Opens an issued letter's PDF through a 60-second signed link. */
export function useOpenLetter() {
  const getUrl = useServerFn(issuedLetterDownloadUrl);
  return async (letterId: string) => {
    try {
      const { url } = await getUrl({ data: { letterId } });
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      fail(e);
    }
  };
}

export function useLetterActions() {
  const qc = useQueryClient();
  const preview = useServerFn(previewLetter);
  const issue = useServerFn(issueHrLetter);
  const save = useServerFn(updateLetterTemplate);
  return {
    preview: useMutation({
      mutationFn: (data: LetterRequest) => preview({ data }),
      onError: fail,
    }),
    issue: useMutation({
      mutationFn: (data: LetterRequest) => issue({ data }),
      onSuccess: (r) => {
        toast.success(`Letter ${r.letterNumber} issued.`);
        void qc.invalidateQueries({ queryKey: ["issued-letters"] });
        void qc.invalidateQueries({ queryKey: ["employee-documents"] });
      },
      onError: fail,
    }),
    saveTemplate: useMutation({
      mutationFn: (data: { key: LetterType; body: string; enabled: boolean }) =>
        save({ data }),
      onSuccess: () => {
        toast.success("Template saved.");
        void qc.invalidateQueries({ queryKey: ["letter-templates"] });
      },
      onError: fail,
    }),
  };
}
