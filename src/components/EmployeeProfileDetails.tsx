import type { ReactNode } from "react";
import { Building2, User } from "lucide-react";

import { StatusChip } from "@/components/StatusChip";
import { formatDateIst } from "@/lib/format";

export type ProfilePerson = { name: string; email?: string | null };

export type EmployeeProfileDetailsData = {
  name: string;
  email: string;
  employeeCode: string | null;
  phone: string | null;
  team: string | null;
  joinDate: string;
  exitDate?: string | null | undefined;
  firstLoginAt?: string | null | undefined;
  /** pending = invited, not yet signed in. active = false is a former employee. */
  status: string;
  active: boolean;
  reportingManager: ProfilePerson | null;
  skipLevelManager: ProfilePerson | null;
  hrContact: ProfilePerson | null;
};

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 border-b py-2 last:border-b-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-right text-sm font-medium text-foreground break-words">
        {value || "—"}
      </span>
    </div>
  );
}

function personText(p: ProfilePerson | null): string {
  if (!p) return "";
  return p.email ? `${p.name} (${p.email})` : p.name;
}

/** The one-word state of a person, shared by the profile page and the dialog. */
export function EmployeeStatusChip({
  status,
  active,
}: {
  status: string;
  active: boolean;
}) {
  if (!active) return <StatusChip tone="neutral" label="Former employee" />;
  return (
    <StatusChip
      status={status === "pending" ? "pending_first_login" : "active"}
    />
  );
}

/** "Ask your HR admin" with a real way to reach them. */
export function AskHrAction({
  hrContact,
}: {
  hrContact: ProfilePerson | null;
}) {
  if (hrContact?.email) {
    return (
      <p className="text-xs text-muted-foreground">
        To change any of this, ask your HR admin:{" "}
        <a
          className="font-medium text-foreground underline underline-offset-2"
          href={`mailto:${hrContact.email}?subject=${encodeURIComponent("Please update my details")}`}
        >
          email {hrContact.name}
        </a>
        .
      </p>
    );
  }
  return (
    <p className="text-xs text-muted-foreground">
      To change any of this, ask your HR admin
      {hrContact ? ` (${hrContact.name})` : ""}.
    </p>
  );
}

/**
 * The same facts about a person on the My profile page and in the profile dialog:
 * employment, contact and who they report to.
 */
export function EmployeeProfileDetails({
  data,
  showAskHr = false,
}: {
  data: EmployeeProfileDetailsData;
  /** Shown to the person looking at their own profile. */
  showAskHr?: boolean;
}) {
  return (
    <div className="space-y-4">
      <section className="rounded-md border bg-card text-card-foreground">
        <header className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <User className="size-3.5 text-muted-foreground" aria-hidden />
            Employment and contact
          </h2>
          <EmployeeStatusChip status={data.status} active={data.active} />
        </header>
        <div className="px-4">
          <Row label="Name" value={data.name} />
          <Row label="Email" value={data.email} />
          <Row label="Employee ID" value={data.employeeCode} />
          <Row label="Phone" value={data.phone} />
          <Row label="Team" value={data.team ?? "No team assigned"} />
          <Row label="Joined" value={formatDateIst(data.joinDate)} />
          {data.exitDate && (
            <Row label="Last day" value={formatDateIst(data.exitDate)} />
          )}
          {data.firstLoginAt && (
            <Row
              label="First sign-in"
              value={formatDateIst(data.firstLoginAt)}
            />
          )}
        </div>
      </section>

      <section className="rounded-md border bg-card text-card-foreground">
        <header className="border-b px-4 py-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <Building2 className="size-3.5 text-muted-foreground" aria-hidden />
            Reporting line
          </h2>
        </header>
        <div className="px-4">
          <Row
            label="Reporting manager"
            value={personText(data.reportingManager)}
          />
          <Row
            label="Skip-level manager"
            value={personText(data.skipLevelManager)}
          />
          <Row label="HR contact" value={personText(data.hrContact)} />
        </div>
        {showAskHr && (
          <div className="border-t px-4 py-3">
            <AskHrAction hrContact={data.hrContact} />
          </div>
        )}
      </section>
    </div>
  );
}
