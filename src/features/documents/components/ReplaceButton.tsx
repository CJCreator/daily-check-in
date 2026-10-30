import { useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  fileToBase64,
  useDocumentMutations,
} from "@/features/documents/hooks/useDocuments";
import { validateDocumentFile } from "@/lib/documents";
import type { EmployeeDocumentRow } from "@/lib/documents.functions";

/** Picks a new file and uploads it as the next version; the old document is archived. */
export function ReplaceButton({ doc }: { doc: EmployeeDocumentRow }) {
  const input = useRef<HTMLInputElement>(null);
  const { replace } = useDocumentMutations();

  async function onPick(file: File | undefined) {
    if (!file) return;
    const check = validateDocumentFile({
      contentType: file.type,
      size: file.size,
    });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    replace.mutate({
      data: {
        documentId: doc.id,
        typeKey: doc.type?.key ?? "other",
        title: doc.title,
        fileName: file.name,
        contentType: file.type,
        base64: await fileToBase64(file),
        issuedOn: doc.issued_on,
        expiresOn: doc.expires_on,
      },
    });
    if (input.current) input.current.value = "";
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        className="hidden"
        accept="application/pdf,image/png,image/jpeg"
        aria-label={`Replacement file for ${doc.title}`}
        onChange={(e) => void onPick(e.target.files?.[0])}
      />
      <Button
        size="sm"
        variant="outline"
        className="h-7 text-xs"
        disabled={replace.isPending}
        onClick={() => input.current?.click()}
      >
        {replace.isPending ? "Replacing..." : "Replace"}
      </Button>
    </>
  );
}
