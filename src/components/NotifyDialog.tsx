import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { plural } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { EMAIL_TEMPLATES, type EmailTemplateKey } from "@/lib/email-templates";
import { sendNotificationEmails } from "@/lib/notify-email.functions";
import { listNotificationTemplates } from "@/lib/templates.functions";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employees: { id: string; name: string }[];
};

export function NotifyDialog({ open, onOpenChange, employees }: Props) {
  const send = useServerFn(sendNotificationEmails);
  const fetchTemplates = useServerFn(listNotificationTemplates);
  const [template, setTemplate] = useState<EmailTemplateKey>("welcome");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const { data: savedTemplates = [] } = useQuery({
    queryKey: ["notification-templates"],
    queryFn: () => fetchTemplates(),
    enabled: open,
  });

  const redirectTo = useMemo(
    () =>
      typeof window === "undefined"
        ? ""
        : `${window.location.origin}/set-password`,
    [],
  );

  async function submit() {
    setBusy(true);
    try {
      const result = await send({
        data: {
          employeeIds: employees.map((e) => e.id),
          template,
          subject,
          body,
          redirectTo,
        },
      });
      if (result.sent.length)
        toast.success(
          `Email sent to ${plural(result.sent.length, "person", "people")}`,
        );
      result.skipped
        .slice(0, 4)
        .forEach((s) => toast.error(`${s.name}: ${s.reason}`));
      if (result.sent.length) onOpenChange(false);
    } catch (e) {
      toastError(e, "Could not send the email.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Notify {plural(employees.length, "person", "people")}
          </DialogTitle>
          <DialogDescription>
            Emails only go out when you send them — nothing is automatic.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="template">Email</Label>
            <select
              id="template"
              value={template}
              onChange={(e) => setTemplate(e.target.value as EmailTemplateKey)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm max-md:h-11"
            >
              {Object.entries(EMAIL_TEMPLATES).map(([key, t]) => (
                <option key={key} value={key}>
                  {t.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {EMAIL_TEMPLATES[template].description}
            </p>
          </div>

          {EMAIL_TEMPLATES[template].freeText && (
            <>
              {savedTemplates.length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor="saved-template">
                    Load saved template (optional)
                  </Label>
                  <select
                    id="saved-template"
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm max-md:h-11"
                    defaultValue=""
                    onChange={(e) => {
                      const t = savedTemplates.find(
                        (x) => x.id === e.target.value,
                      );
                      if (t) {
                        setSubject(t.subject);
                        setBody(t.body);
                      }
                    }}
                  >
                    <option value="">
                      — Select an announcement template —
                    </option>
                    {savedTemplates
                      .filter(
                        (t) =>
                          t.template_type === "announcement" ||
                          template === "announcement",
                      )
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="subject">Subject</Label>
                <Input
                  id="subject"
                  value={subject}
                  maxLength={200}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="body">Message</Label>
                <Textarea
                  id="body"
                  value={body}
                  maxLength={4000}
                  rows={6}
                  onChange={(e) => setBody(e.target.value)}
                />
              </div>
              <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-warning-text">
                Custom message emails can't go out until a verified sending
                address is set up for CheckInDaily. Set-up emails for pending
                accounts work already.
              </p>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={submit}
            disabled={busy || employees.length === 0}
          >
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
