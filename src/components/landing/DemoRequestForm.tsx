import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { submitDemoRequest } from "@/lib/demo-requests.functions";
import {
  DEMO_FORM_MESSAGES,
  demoRequestFields,
  demoRequestSchema,
  type DemoRequestField,
} from "@/lib/demo-request";

type FieldErrors = Partial<Record<DemoRequestField, string>>;

const initialValues = {
  name: "",
  work_email: "",
  company: "",
  team_size: "",
  message: "",
  website: "",
};

export function DemoRequestForm() {
  const submit = useServerFn(submitDemoRequest);
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, setPending] = useState(false);
  const successRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (success) successRef.current?.focus();
  }, [success]);

  function update(field: DemoRequestField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError("");
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const parsed = demoRequestSchema.safeParse(values);
    if (!parsed.success) {
      const nextErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (
          typeof field === "string" &&
          demoRequestFields.includes(field as DemoRequestField) &&
          !nextErrors[field as DemoRequestField]
        ) {
          nextErrors[field as DemoRequestField] = issue.message;
        }
      }
      setErrors(nextErrors);
      setFormError("Check the highlighted fields and try again.");
      const firstField = demoRequestFields.find((field) => nextErrors[field]);
      if (firstField) {
        event.currentTarget
          .querySelector<HTMLInputElement>(`[name="${firstField}"]`)
          ?.focus();
      }
      return;
    }

    setPending(true);
    setFormError("");

    try {
      const result = await submit({ data: values });
      if (result.ok) {
        setSuccess(result.message);
        return;
      }

      if (result.fieldErrors) {
        setErrors(result.fieldErrors as FieldErrors);
      }
      setFormError(result.message);
    } catch {
      setFormError(DEMO_FORM_MESSAGES.genericError);
    } finally {
      setPending(false);
    }
  }

  if (success) {
    return (
      <div
        ref={successRef}
        tabIndex={-1}
        role="status"
        className="border border-emerald-300 bg-emerald-50/70 p-6 text-emerald-950 focus:outline-none"
      >
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-emerald-700">
          Request received
        </p>
        <p className="mt-3 text-lg font-semibold leading-snug">{success}</p>
        <p className="mt-2 text-sm leading-relaxed text-emerald-900/80">
          No account is created yet. We use these details only to reply about
          CheckInDaily.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="demo-name" className="text-sm font-medium">
            Full name
          </label>
          <input
            id="demo-name"
            name="name"
            type="text"
            autoComplete="name"
            required
            value={values.name}
            onChange={(event) => update("name", event.target.value)}
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? "demo-name-error" : undefined}
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus:border-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
          />
          {errors.name ? (
            <p id="demo-name-error" className="text-xs text-destructive">
              {errors.name}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="demo-email" className="text-sm font-medium">
            Work email
          </label>
          <input
            id="demo-email"
            name="work_email"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            value={values.work_email}
            onChange={(event) => update("work_email", event.target.value)}
            aria-invalid={!!errors.work_email}
            aria-describedby={
              errors.work_email ? "demo-email-error" : undefined
            }
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus:border-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
          />
          {errors.work_email ? (
            <p id="demo-email-error" className="text-xs text-destructive">
              {errors.work_email}
            </p>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="demo-company" className="text-sm font-medium">
            Company
          </label>
          <input
            id="demo-company"
            name="company"
            type="text"
            autoComplete="organization"
            required
            value={values.company}
            onChange={(event) => update("company", event.target.value)}
            aria-invalid={!!errors.company}
            aria-describedby={errors.company ? "demo-company-error" : undefined}
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus:border-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
          />
          {errors.company ? (
            <p id="demo-company-error" className="text-xs text-destructive">
              {errors.company}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="demo-team-size" className="text-sm font-medium">
            Team size <span className="text-muted-foreground">(optional)</span>
          </label>
          <input
            id="demo-team-size"
            name="team_size"
            type="text"
            inputMode="numeric"
            value={values.team_size}
            onChange={(event) => update("team_size", event.target.value)}
            aria-invalid={!!errors.team_size}
            aria-describedby={
              errors.team_size ? "demo-team-size-error" : undefined
            }
            className="h-11 w-full rounded-md border bg-background px-3 text-sm outline-none transition-colors focus:border-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
            placeholder="e.g. 25–100"
          />
          {errors.team_size ? (
            <p id="demo-team-size-error" className="text-xs text-destructive">
              {errors.team_size}
            </p>
          ) : null}
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="demo-message" className="text-sm font-medium">
          What would you like to fix?{" "}
          <span className="text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id="demo-message"
          name="message"
          rows={4}
          value={values.message}
          onChange={(event) => update("message", event.target.value)}
          aria-invalid={!!errors.message}
          aria-describedby={errors.message ? "demo-message-error" : undefined}
          className="w-full rounded-md border bg-background px-3 py-2.5 text-sm outline-none transition-colors focus:border-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
          placeholder="Attendance leakage, leave approvals, payroll prep…"
        />
        {errors.message ? (
          <p id="demo-message-error" className="text-xs text-destructive">
            {errors.message}
          </p>
        ) : null}
      </div>

      <div className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="demo-website">Website</label>
        <input
          id="demo-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={values.website}
          onChange={(event) =>
            setValues((current) => ({
              ...current,
              website: event.target.value,
            }))
          }
        />
      </div>

      {formError ? (
        <p
          role="alert"
          className="border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Sending request…
          </>
        ) : (
          <>
            Request a demo
            <ArrowRight className="size-4" aria-hidden="true" />
          </>
        )}
      </button>

      <p className="text-xs leading-relaxed text-muted-foreground">
        We use these details only to reply about CheckInDaily. No account is
        created until you choose to start.
      </p>
    </form>
  );
}
