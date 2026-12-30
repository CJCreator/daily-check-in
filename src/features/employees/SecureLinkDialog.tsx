import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTimeIst } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import {
  createDocumentLink,
  getDocumentLinkPanel,
  revokeDocumentLink,
} from "@/lib/secure-document-link.functions";

const STATE_LABEL = {
  open: "Open",
  used: "Used",
  revoked: "Revoked",
  expired: "Expired",
};

/** One-time download links for a former employee's own documents. */
export function SecureLinkDialog({
  employee,
  onClose,
}: {
  employee: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const employeeId = employee?.id ?? null;
  const [chosen, setChosen] = useState<number[]>([]);
  const [days, setDays] = useState("7");
  const [newLink, setNewLink] = useState<string | null>(null);
  useEffect(() => {
    setChosen([]);
    setDays("7");
    setNewLink(null);
  }, [employeeId]);

  const queryClient = useQueryClient();
  const queryKey = ["document-links", employeeId];
  const panelFn = useServerFn(getDocumentLinkPanel);
  const createFn = useServerFn(createDocumentLink);
  const revokeFn = useServerFn(revokeDocumentLink);

  const panel = useQuery({
    queryKey,
    enabled: !!employeeId,
    queryFn: () => panelFn({ data: { employeeId: employeeId! } }),
  });
  const documents = panel.data?.documents ?? [];

  const create = useMutation({
    mutationFn: () =>
      createFn({
        data: {
          employeeId: employeeId!,
          documents: chosen.map((i) => documents[i]!),
          expiresInDays: Number(days),
        },
      }),
    onSuccess: (result) => {
      setNewLink(`${window.location.origin}${result.linkPath}`);
      setChosen([]);
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (e: unknown) => toastError(e, "Could not create the link."),
  });

  const revoke = useMutation({
    mutationFn: (linkId: string) => revokeFn({ data: { linkId } }),
    onSuccess: () => {
      setNewLink(null);
      toast.success("Link revoked.");
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (e: unknown) => toastError(e, "Could not revoke the link."),
  });

  return (
    <Dialog open={!!employee} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Document link for {employee?.name}</DialogTitle>
          <DialogDescription>
            A link that works once, so a former employee can download their own
            documents. Send it to them yourself.
          </DialogDescription>
        </DialogHeader>
        {panel.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : panel.isError ? (
          <p className="text-sm text-destructive-text">
            Could not load this person's documents.
          </p>
        ) : !panel.data?.available ? (
          <p className="text-sm text-muted-foreground">
            Ask your admin to apply update 0131 to create document links.
          </p>
        ) : (
          <div className="space-y-4 text-sm">
            {newLink && (
              <div className="space-y-1.5 rounded-md border p-3">
                <Label htmlFor="new-link">
                  Copy this link now. It won't be shown again.
                </Label>
                <Input
                  id="new-link"
                  readOnly
                  value={newLink}
                  onFocus={(e) => e.target.select()}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    navigator.clipboard.writeText(newLink).then(
                      () => toast.success("Link copied."),
                      () => toast.error("Select the link and copy it."),
                    )
                  }
                >
                  Copy link
                </Button>
              </div>
            )}
            {documents.length === 0 ? (
              <p className="text-muted-foreground">
                There are no documents to share for this person.
              </p>
            ) : (
              <fieldset className="space-y-1.5">
                <legend className="font-medium">Documents to share</legend>
                <div className="max-h-48 overflow-y-auto rounded-md border p-2">
                  {documents.map((doc, i) => (
                    <label key={i} className="flex items-center gap-2 py-1">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={chosen.includes(i)}
                        onChange={(e) =>
                          setChosen(
                            e.target.checked
                              ? [...chosen, i]
                              : chosen.filter((x) => x !== i),
                          )
                        }
                      />
                      {doc.label}
                    </label>
                  ))}
                </div>
                <div className="flex items-end gap-2 pt-1">
                  <div className="space-y-1">
                    <Label htmlFor="link-days">Days it stays open (1-30)</Label>
                    <Input
                      id="link-days"
                      type="number"
                      min={1}
                      max={30}
                      className="w-28"
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                    />
                  </div>
                  <Button
                    loading={create.isPending}
                    disabled={chosen.length === 0}
                    onClick={() => create.mutate()}
                  >
                    Create link
                  </Button>
                </div>
              </fieldset>
            )}
            {panel.data.links.length > 0 && (
              <ul className="space-y-1 text-xs">
                {panel.data.links.map((link) => (
                  <li
                    key={link.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b py-1 last:border-0"
                  >
                    <span>
                      {formatDateTimeIst(link.issuedAt)} · {link.documentCount}{" "}
                      document(s) · {STATE_LABEL[link.state]}
                      {link.state === "open" &&
                        ` until ${formatDateTimeIst(link.expiresAt)}`}
                    </span>
                    {link.state === "open" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={revoke.isPending}
                        onClick={() => revoke.mutate(link.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
