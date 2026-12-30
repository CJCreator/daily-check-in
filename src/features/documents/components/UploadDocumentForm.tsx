import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  fileToBase64,
  useDocumentMutations,
} from "@/features/documents/hooks/useDocuments";
import { MAX_DOCUMENT_LABEL, validateDocumentFile } from "@/lib/documents";
import type { DocumentTypeRow } from "@/lib/documents.functions";

export function UploadDocumentForm({
  employeeId,
  types,
}: {
  employeeId: string;
  types: DocumentTypeRow[];
}) {
  const { upload } = useDocumentMutations();
  const [typeKey, setTypeKey] = useState("");
  const [title, setTitle] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);

  const type = types.find((t) => t.key === typeKey);
  const ready =
    !!type &&
    title.trim() !== "" &&
    !!file &&
    (!type.requires_expiry || !!expiresOn);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !type) return;
    const check = validateDocumentFile({
      contentType: file.type,
      size: file.size,
    });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    upload.mutate(
      {
        data: {
          employeeId,
          typeKey,
          title,
          fileName: file.name,
          contentType: file.type,
          base64: await fileToBase64(file),
          issuedOn: issuedOn || null,
          expiresOn: expiresOn || null,
        },
      },
      {
        onSuccess: () => {
          setTitle("");
          setIssuedOn("");
          setExpiresOn("");
          setFile(null);
          setFileKey((k) => k + 1);
        },
      },
    );
  }

  return (
    <form
      onSubmit={submit}
      className="grid gap-3 surface p-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      <div className="space-y-1.5">
        <Label htmlFor="doc-type">Document type</Label>
        <Select value={typeKey} onValueChange={setTypeKey}>
          <SelectTrigger id="doc-type">
            <SelectValue placeholder="Choose a type" />
          </SelectTrigger>
          <SelectContent>
            {types.map((t) => (
              <SelectItem key={t.key} value={t.key}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="doc-title">Title</Label>
        <Input
          id="doc-title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="doc-file">
          File (PDF, PNG or JPEG, up to {MAX_DOCUMENT_LABEL})
        </Label>
        <Input
          key={fileKey}
          id="doc-file"
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="doc-issued">Issued on</Label>
        <Input
          id="doc-issued"
          type="date"
          value={issuedOn}
          onChange={(e) => setIssuedOn(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="doc-expires">
          Expires on{type?.requires_expiry ? " (required)" : " (optional)"}
        </Label>
        <Input
          id="doc-expires"
          type="date"
          min={issuedOn || undefined}
          value={expiresOn}
          onChange={(e) => setExpiresOn(e.target.value)}
        />
      </div>
      <div className="flex items-end">
        <Button type="submit" disabled={!ready || upload.isPending}>
          {upload.isPending ? "Uploading..." : "Upload document"}
        </Button>
      </div>
    </form>
  );
}
