import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  archiveDocument,
  documentDownloadUrl,
  listDocumentTypes,
  listEmployeeDocuments,
  listExpiringDocuments,
  listMyDocuments,
  replaceEmployeeDocument,
  uploadEmployeeDocument,
} from "@/lib/documents.functions";

export const documentTypesQuery = queryOptions({
  queryKey: ["document-types"],
  queryFn: () => listDocumentTypes(),
});

export const myDocumentsQuery = queryOptions({
  queryKey: ["my-documents"],
  queryFn: () => listMyDocuments(),
});

export const employeeDocumentsQuery = (employeeId: string | null) =>
  queryOptions({
    queryKey: ["employee-documents", employeeId],
    queryFn: () => listEmployeeDocuments({ data: { employeeId: employeeId! } }),
    enabled: !!employeeId,
  });

export const expiringDocumentsQuery = queryOptions({
  queryKey: ["expiring-documents"],
  queryFn: () => listExpiringDocuments(),
});

/** Opens a document through a 60-second signed link. */
export function useOpenDocument() {
  const getUrl = useServerFn(documentDownloadUrl);
  return async (documentId: string) => {
    try {
      const { url } = await getUrl({ data: { documentId } });
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not open the document.",
      );
    }
  };
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function useDocumentMutations() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["employee-documents"] });
    void qc.invalidateQueries({ queryKey: ["expiring-documents"] });
    void qc.invalidateQueries({ queryKey: ["my-documents"] });
  };
  const upload = useServerFn(uploadEmployeeDocument);
  const replace = useServerFn(replaceEmployeeDocument);
  const archive = useServerFn(archiveDocument);

  const fail = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Something went wrong.");

  return {
    upload: useMutation({
      mutationFn: upload,
      onSuccess: () => {
        toast.success("Document uploaded.");
        refresh();
      },
      onError: fail,
    }),
    replace: useMutation({
      mutationFn: replace,
      onSuccess: () => {
        toast.success("Document replaced.");
        refresh();
      },
      onError: fail,
    }),
    archive: useMutation({
      mutationFn: archive,
      onSuccess: () => {
        toast.success("Document archived.");
        refresh();
      },
      onError: fail,
    }),
  };
}
