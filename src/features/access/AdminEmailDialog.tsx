import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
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
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AccessPerson } from "@/lib/access.functions";
import { changeAdminSignInEmail } from "@/lib/employee.functions";
import { toastError } from "@/lib/friendly-error";
import { queryKeys } from "@/lib/queryKeys";
import { announceSignIn } from "@/features/employees/sign-in-toasts";

/** Admins can't open the HR edit form, so an Admin's sign-in email is corrected here. */
export function AdminEmailDialog({
  person,
  onClose,
}: {
  person: AccessPerson | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [again, setAgain] = useState("");
  const [reason, setReason] = useState("");
  useEffect(() => {
    setEmail(person?.email ?? "");
    setAgain("");
    setReason("");
  }, [person?.employeeId, person?.email]);

  const change = useMutation({
    mutationFn: async (target: AccessPerson) =>
      changeAdminSignInEmail({
        data: {
          employeeId: target.employeeId,
          email,
          confirm_email: again,
          reason,
          redirect_to: `${window.location.origin}/set-password`,
        },
      }),
    onSuccess: ({ signIn }, target) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.roles() });
      queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
      onClose();
      toast.success("Sign-in email changed");
      announceSignIn(signIn, target.employeeId);
    },
    onError: (e) => toastError(e, "Could not change the email"),
  });

  if (!person) return null;
  const unchanged =
    email.trim().toLowerCase() === person.email.trim().toLowerCase();
  const matches = email.trim().toLowerCase() === again.trim().toLowerCase();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change sign-in email for {person.name}</DialogTitle>
          <DialogDescription>
            Saving signs them out everywhere and emails a link to set a new
            password to the new address.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="admin-email">New email</Label>
            <Input
              id="admin-email"
              type="email"
              value={email}
              maxLength={255}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-email-again">New email again</Label>
            <Input
              id="admin-email-again"
              type="email"
              value={again}
              maxLength={255}
              aria-invalid={!matches && again !== ""}
              aria-describedby="admin-email-again-error"
              onChange={(e) => setAgain(e.target.value)}
            />
            <FieldError id="admin-email-again-error">
              {!matches && again !== ""
                ? "The two email addresses don't match."
                : undefined}
            </FieldError>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-email-reason">Reason</Label>
            <Input
              id="admin-email-reason"
              value={reason}
              maxLength={500}
              placeholder="For example: typo in the address"
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={change.isPending}
            disabled={
              change.isPending ||
              unchanged ||
              !matches ||
              reason.trim().length < 5
            }
            onClick={() => change.mutate(person)}
          >
            Change email
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
