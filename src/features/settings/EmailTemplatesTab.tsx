import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  listNotificationTemplates,
  saveNotificationTemplate,
  deleteNotificationTemplate,
} from "@/lib/templates.functions";
import { toastError } from "@/lib/friendly-error";

export function EmailTemplatesTab() {
  const queryClient = useQueryClient();
  const fetchTemplates = useServerFn(listNotificationTemplates);
  const mutateTemplate = useServerFn(saveNotificationTemplate);
  const removeTemplate = useServerFn(deleteNotificationTemplate);
  const [templateToDelete, setTemplateToDelete] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const templatesQ = useQuery({
    queryKey: ["notification-templates"],
    queryFn: () => fetchTemplates(),
  });

  // Template Draft modal state
  const [templateDraft, setTemplateDraft] = useState<{
    id?: string;
    title: string;
    template_type: "welcome" | "announcement";
    subject: string;
    body: string;
  } | null>(null);

  // Template save mutation
  const saveTemplateMutation = useMutation({
    mutationFn: async (d: NonNullable<typeof templateDraft>) => {
      await mutateTemplate({ data: d });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-templates"] });
      setTemplateDraft(null);
      toast.success("Notification template saved");
    },
    onError: (e: unknown) => toastError(e),
  });

  // Template delete mutation
  const deleteTemplateMutation = useMutation({
    mutationFn: async (id: string) => {
      await removeTemplate({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-templates"] });
      toast.success("Notification template deleted");
    },
    onError: (e: unknown) => toastError(e),
  });

  return (
    <>
      <div className="rounded-md border bg-card p-5 text-card-foreground space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Notification Templates
            </h2>
            <p className="text-xs text-muted-foreground">
              Reusable announcement and welcome email templates for employee
              communications.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() =>
              setTemplateDraft({
                title: "",
                template_type: "announcement",
                subject: "",
                body: "",
              })
            }
            className="gap-1.5"
          >
            <Plus className="size-4" />
            Add Template
          </Button>
        </div>

        <QueryState
          query={templatesQ}
          empty={{
            heading: "No notification templates configured",
            subtext: 'Click "Add Template" to create one.',
          }}
        >
          {(templatesData) => (
            <DataTableFrame className="rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Title</th>
                    <th className="px-3 py-2 text-left font-medium">Type</th>
                    <th className="px-3 py-2 text-left font-medium">Subject</th>
                    <th className="px-3 py-2 text-right font-medium">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {templatesData.map((t) => (
                    <tr
                      key={t.id}
                      className="border-t hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-3 py-2 font-medium">{t.title}</td>
                      <td className="px-3 py-2 text-xs">
                        <span className="rounded bg-muted px-1.5 py-0.5 font-medium uppercase text-xs">
                          {t.template_type}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {t.subject}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setTemplateDraft({ ...t })}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setTemplateToDelete({ id: t.id, title: t.title })
                            }
                          >
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTableFrame>
          )}
        </QueryState>
      </div>

      <ConfirmDialog
        open={!!templateToDelete}
        onOpenChange={(o) => !o && setTemplateToDelete(null)}
        title={`Delete template "${templateToDelete?.title ?? ""}"?`}
        tone="destructive"
        irreversible
        confirmLabel="Delete template"
        onConfirm={async () => {
          if (templateToDelete)
            await deleteTemplateMutation.mutateAsync(templateToDelete.id);
        }}
      />

      <Dialog
        open={!!templateDraft}
        onOpenChange={(open) => !open && setTemplateDraft(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {templateDraft?.id
                ? "Edit Notification Template"
                : "New Notification Template"}
            </DialogTitle>
            <DialogDescription>
              Create or modify a reusable template for employee notifications.
            </DialogDescription>
          </DialogHeader>
          {templateDraft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="t-title">Template Title</Label>
                <Input
                  id="t-title"
                  value={templateDraft.title}
                  placeholder="e.g. Monthly Town Hall Reminder"
                  onChange={(e) =>
                    setTemplateDraft({
                      ...templateDraft,
                      title: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-type">Type</Label>
                <Select
                  value={templateDraft.template_type}
                  onValueChange={(val: "welcome" | "announcement") =>
                    setTemplateDraft({ ...templateDraft, template_type: val })
                  }
                >
                  <SelectTrigger id="t-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="announcement">
                      General Announcement
                    </SelectItem>
                    <SelectItem value="welcome">Welcome Onboarding</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-subj">Subject Line</Label>
                <Input
                  id="t-subj"
                  value={templateDraft.subject}
                  placeholder="Subject line for email"
                  onChange={(e) =>
                    setTemplateDraft({
                      ...templateDraft,
                      subject: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-body">Email Body</Label>
                <textarea
                  id="t-body"
                  rows={5}
                  value={templateDraft.body}
                  placeholder="Message text..."
                  onChange={(e) =>
                    setTemplateDraft({ ...templateDraft, body: e.target.value })
                  }
                  className="w-full rounded-md border bg-background p-2 text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                templateDraft && saveTemplateMutation.mutate(templateDraft)
              }
              disabled={saveTemplateMutation.isPending}
            >
              Save Template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
