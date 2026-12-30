import { useState } from "react";
import { useUnsavedChangesWarning } from "@/hooks/useUnsavedChangesWarning";
import { formatDateIst, formatNumberIn } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { amountProblem, parseAmountText } from "@/features/tax/amount";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import {
  normalizeDeclaration,
  proofSizeProblem,
  type DeclarationFields,
} from "@/lib/tax-declarations";
import {
  HRA_CITIES_ADDED_2026_27,
  calculateProjectedMonthlyTds,
  hraHalfCities,
  taxTableWarning,
  type TaxDeclarations,
  type TaxProofDocument,
} from "@/lib/tax";
import { getTodayInIst } from "@/lib/timezone";
import {
  cutoffLabel,
  getTaxProofLink,
  isDeclarationLocked,
  proofCutoffDate,
  storeTaxProofFile,
  uploadTaxProof,
  verifyTaxDeclaration,
} from "@/lib/tax.functions";

type AmountKey =
  | "section_80c"
  | "section_80d"
  | "section_80ccd_1b"
  | "section_80e"
  | "section_80g"
  | "section_80tta"
  | "section_24b"
  | "other_exemptions";

const AMOUNT_FIELDS: { key: AmountKey; label: string; hint: string }[] = [
  {
    key: "section_80c",
    label: "Section 80C",
    hint: "PF, ELSS, life insurance, tuition fees. Up to 1,50,000.",
  },
  {
    key: "section_80d",
    label: "Section 80D",
    hint: "Medical insurance premium. Up to 1,00,000.",
  },
  {
    key: "section_80ccd_1b",
    label: "Section 80CCD(1B)",
    hint: "Additional NPS contribution. Up to 50,000.",
  },
  {
    key: "section_80e",
    label: "Section 80E",
    hint: "Interest on an education loan.",
  },
  { key: "section_80g", label: "Section 80G", hint: "Donations." },
  {
    key: "section_80tta",
    label: "Section 80TTA",
    hint: "Savings account interest. Up to 10,000.",
  },
  {
    key: "section_24b",
    label: "Section 24(b)",
    hint: "Home loan interest. Up to 2,00,000.",
  },
  {
    key: "other_exemptions",
    label: "Other exemptions",
    hint: "Any other amount you can claim.",
  },
];

const VERIFIED_KEYS: Record<AmountKey, keyof DeclarationFields> = {
  section_80c: "section_80c_verified",
  section_80d: "section_80d_verified",
  section_80ccd_1b: "section_80ccd_1b_verified",
  section_80e: "section_80e_verified",
  section_80g: "section_80g_verified",
  section_80tta: "section_80tta_verified",
  section_24b: "section_24b_verified",
  other_exemptions: "other_exemptions_verified",
};

const MONEY_KEYS = [
  "section_80c",
  "section_80d",
  "section_80ccd_1b",
  "section_80e",
  "section_80g",
  "section_80tta",
  "section_24b",
  "annual_rent_paid",
  "other_exemptions",
] as const;

function cleanForm(
  form: Record<string, string | boolean | number>,
): Record<string, string | boolean | number> {
  const out = { ...form };
  for (const k of MONEY_KEYS) {
    const n = parseAmountText(form[k] ?? 0);
    out[k] = Number.isNaN(n) ? String(form[k]) : n;
  }
  return out;
}

/**
 * A typed amount as a number for the live comparison and labels. Amounts are shown grouped
 * ("1,50,000") after blur, so plain Number() would give NaN. Text that isn't a number counts
 * as 0 here; the field itself shows the error.
 */
function amountOf(value: string | boolean | number | undefined): number {
  const n = parseAmountText(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

const anyOf = new Intl.ListFormat("en-GB", { type: "disjunction" });
const allOf = new Intl.ListFormat("en-GB", { type: "conjunction" });

const REGIMES = [
  ["new", "New regime", "Lower slab rates. No investment deductions."],
  ["old", "Old regime", "Higher slab rates. Claim the deductions below."],
] as const;

interface Props {
  initial: DeclarationFields;
  readOnly: boolean;
  saving: boolean;
  /** May return a promise; the unsaved-changes warning clears only once it resolves. */
  onSave: (declaration: DeclarationFields) => void | Promise<unknown>;
  financialYear?: string;
  /** Company tax verification cutoff (MM-DD); the 15 Feb default when absent. */
  cutoff?: string | null;
  employeeId?: string;
  isHr?: boolean;
  /** When the loaded copy was last changed; HR's check is refused if it has changed since. */
  updatedAt?: string | null;
  /** False until a declaration has been saved once, so the defaults can be saved as they are. */
  saved?: boolean;
}

export function DeclarationForm({
  initial,
  saved = true,
  readOnly,
  saving,
  onSave,
  financialYear,
  cutoff,
  employeeId,
  isHr,
  updatedAt,
}: Props) {
  const queryClient = useQueryClient();
  const uploadTaxProofFn = useServerFn(uploadTaxProof);
  const storeTaxProofFileFn = useServerFn(storeTaxProofFile);
  const getTaxProofLinkFn = useServerFn(getTaxProofLink);
  const verifyTaxDeclarationFn = useServerFn(verifyTaxDeclaration);

  const [form, setForm] = useState<Record<string, string | boolean | number>>(
    () => ({
      regime: initial.regime,
      section_80c: initial.section_80c,
      section_80d: initial.section_80d,
      section_80ccd_1b: initial.section_80ccd_1b,
      section_80e: initial.section_80e,
      section_80g: initial.section_80g,
      section_80tta: initial.section_80tta,
      section_24b: initial.section_24b,
      annual_rent_paid: initial.annual_rent_paid,
      landlord_pan: initial.landlord_pan ?? "",
      metro_city: initial.metro_city,
      other_exemptions: initial.other_exemptions,
    }),
  );
  const [error, setError] = useState<string | null>(null);
  // What was last saved (or loaded); anything different is an unsaved change.
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(cleanForm(form)),
  );
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [simulatedSalary, setSimulatedSalary] = useState<string>("1200000");
  const old = form["regime"] === "old";
  // After the company's tax cutoff (IST, default 15 Feb) the owner can no longer change anything.
  // The server enforces it too.
  const locked =
    !readOnly &&
    Boolean(financialYear) &&
    isDeclarationLocked(financialYear as string, getTodayInIst(), cutoff);
  const frozen = readOnly || locked;
  const checked = (initial.verification_status ?? "pending") !== "pending";
  const changed = Boolean(initial.changed_after_check);
  const metroWaiting =
    initial.metro_city_verified != null &&
    initial.metro_city_verified !== initial.metro_city;
  const dirty = JSON.stringify(cleanForm(form)) !== baseline;
  const fieldErrors: Record<string, string | null> = {};
  for (const k of MONEY_KEYS) fieldErrors[k] = amountProblem(form[k] ?? 0);
  const hasFieldError = Object.values(fieldErrors).some(Boolean);
  useUnsavedChangesWarning(!frozen && dirty);

  const [proofDocs, setProofDocs] = useState<TaxProofDocument[]>(
    () => initial.proof_documents ?? [],
  );
  const [uploadSection, setUploadSection] = useState<string>("section_80c");
  const [uploadAmount, setUploadAmount] = useState<string>("");
  const [uploadFileName, setUploadFileName] = useState<string>("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isUploadingProof, setIsUploadingProof] = useState<boolean>(false);

  const [hrVerified, setHrVerified] = useState<Record<string, string>>(() => {
    // Once HR has checked, an approved amount of 0 is an answer, not an empty box.
    return Object.fromEntries(
      MONEY_KEYS.map((key) => [
        key,
        String(initial[checked ? (`${key}_verified` as const) : key] ?? 0),
      ]),
    );
  });
  const [hrNote, setHrNote] = useState<string>(initial.verification_note ?? "");
  const [isVerifying, setIsVerifying] = useState<boolean>(false);

  /** On leaving an amount box, show it grouped the Indian way (1,50,000). */
  function blurAmount(key: string) {
    setTouched((t) => ({ ...t, [key]: true }));
    const n = parseAmountText(form[key] ?? 0);
    if (!Number.isNaN(n) && n >= 0)
      setForm((f) => ({ ...f, [key]: formatNumberIn(n) }));
  }

  function set(key: string, value: string | boolean) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function submit() {
    if (hasFieldError) {
      setTouched(Object.fromEntries(MONEY_KEYS.map((k) => [k, true])));
      setError("Fix the amounts marked below, then save.");
      return;
    }
    try {
      const cleaned = cleanForm(form);
      const declaration = normalizeDeclaration(cleaned);
      setError(null);
      const snapshot = JSON.stringify(cleaned);
      const result = onSave(declaration);
      // Reset the baseline only after the server confirms; a failed save keeps the warning.
      if (result && typeof (result as Promise<unknown>).then === "function") {
        (result as Promise<unknown>).then(
          () => setBaseline(snapshot),
          () => {},
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the declaration.");
    }
  }

  function handleFileSelection(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const tooLarge = proofSizeProblem(file.size);
    if (tooLarge) {
      toast.error(tooLarge);
      e.target.value = "";
      setUploadFileName("");
      setUploadFile(null);
      return;
    }
    setUploadFileName(file.name);
    setUploadFile(file);
  }

  async function openProof(path: string) {
    try {
      const res = await getTaxProofLinkFn({
        data: { path, employeeId: employeeId ?? null },
      });
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toastError(err, "Could not open the proof.");
    }
  }

  async function handleUploadProof() {
    if (!uploadFileName || !uploadFile) {
      toast.error("Please choose a proof document to attach.");
      return;
    }
    setIsUploadingProof(true);
    try {
      const parsedAmount = parseAmountText(uploadAmount);
      if (Number.isNaN(parsedAmount) || parsedAmount < 0) {
        toast.error(
          "Enter the claimed amount as a number, for example 50,000.",
        );
        setIsUploadingProof(false);
        return;
      }
      const hasAmount = Boolean(uploadAmount.trim());
      const bytes = new Uint8Array(await uploadFile.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const stored = await storeTaxProofFileFn({
        data: {
          financialYear: financialYear || "2026-27",
          fileName: uploadFileName,
          contentType: uploadFile.type,
          base64: btoa(binary),
        },
      });
      const res = await uploadTaxProofFn({
        data: {
          financialYear: financialYear || "2026-27",
          section: uploadSection,
          fileName: uploadFileName,
          fileUrl: stored.path,
          ...(hasAmount ? { amount: parsedAmount } : {}),
        },
      });
      if (res.ok && res.document) {
        setProofDocs((prev) => [...prev, res.document]);
        setUploadFileName("");
        setUploadFile(null);
        setUploadAmount("");
        toast.success("Investment proof attached successfully.");
        queryClient.invalidateQueries({ queryKey: ["tax-declaration"] });
      }
    } catch (err) {
      toastError(err, "Failed to attach proof document.");
    } finally {
      setIsUploadingProof(false);
    }
  }

  async function submitHrVerification(
    status: "verified" | "partially_verified" | "rejected",
  ) {
    if (!employeeId || !financialYear) {
      toast.error("Employee ID and financial year are required.");
      return;
    }
    if (
      status !== "rejected" &&
      MONEY_KEYS.some((key) => amountProblem(hrVerified[key] ?? 0))
    ) {
      toast.error("Fix the approved amounts marked in red, then try again.");
      return;
    }
    setIsVerifying(true);
    try {
      const amounts =
        status === "rejected"
          ? {
              section_80c: 0,
              section_80d: 0,
              section_80ccd_1b: 0,
              section_80e: 0,
              section_80g: 0,
              section_80tta: 0,
              section_24b: 0,
              annual_rent_paid: 0,
              other_exemptions: 0,
            }
          : Object.fromEntries(
              MONEY_KEYS.map((key) => [
                key,
                parseAmountText(hrVerified[key] ?? 0),
              ]),
            );

      const trimmedNote = hrNote.trim();
      const res = await verifyTaxDeclarationFn({
        data: {
          employeeId,
          financialYear,
          verifiedAmounts: amounts,
          seenUpdatedAt: updatedAt ?? "",
          verificationStatus: status,
          ...(trimmedNote ? { note: trimmedNote } : {}),
        },
      });
      toast.success(
        `Tax declaration ${status === "verified" ? "verified" : status === "partially_verified" ? "partially verified" : "rejected"} successfully.`,
      );
      if (!res.notified)
        toast.warning(
          "The employee could not be notified. Please tell them yourself.",
        );
      queryClient.invalidateQueries({ queryKey: ["tax-declaration"] });
    } catch (err) {
      toastError(err, "Failed to update verification status.");
    } finally {
      setIsVerifying(false);
    }
  }

  /** After a change, tells HR which claims their earlier approval does not cover. */
  function overApproved(key: AmountKey | "annual_rent_paid") {
    const claimed = amountOf(form[key]);
    if (!changed || claimed <= Number(initial[`${key}_verified`] ?? 0))
      return null;
    return (
      <p className="text-xs text-warning-text">
        {`Claimed ₹${formatNumberIn(claimed)}, more than approved`}
      </p>
    );
  }

  const salaryProblem = amountProblem(simulatedSalary);
  const annualGross = salaryProblem ? 0 : parseAmountText(simulatedSalary);
  const monthlyGross = Math.round(annualGross / 12);

  const currentDeclarations: Partial<TaxDeclarations> = {
    regime: "old",
    section_80c: amountOf(form["section_80c"]),
    section_80d: amountOf(form["section_80d"]),
    section_80ccd_1b: amountOf(form["section_80ccd_1b"]),
    section_80e: amountOf(form["section_80e"]),
    section_80g: amountOf(form["section_80g"]),
    section_80tta: amountOf(form["section_80tta"]),
    section_24b: amountOf(form["section_24b"]),
    annual_rent_paid: amountOf(form["annual_rent_paid"]),
    metro_city: Boolean(form["metro_city"]),
    metro_city_verified: initial.metro_city_verified ?? null,
    other_exemptions: amountOf(form["other_exemptions"]),
    // After HR's check the estimate uses the approved amounts, as pay does.
    verification_status: initial.verification_status ?? "pending",
    ...Object.fromEntries(
      MONEY_KEYS.map((key) => [
        `${key}_verified`,
        Number(initial[`${key}_verified`] ?? 0),
      ]),
    ),
  };

  const newRegimeSim = calculateProjectedMonthlyTds({
    ytdGross: 0,
    ytdTdsDeducted: 0,
    currentMonthGross: monthlyGross,
    monthsCompleted: 0,
    regime: "new",
    financialYear,
  });

  // As in pay: from the cut-off day, claims HR never checked count as zero.
  const pastCutoff =
    financialYear !== undefined &&
    getTodayInIst() >= proofCutoffDate(financialYear, cutoff);

  const oldRegimeSim = calculateProjectedMonthlyTds({
    ytdGross: 0,
    ytdTdsDeducted: 0,
    currentMonthGross: monthlyGross,
    monthsCompleted: 0,
    regime: "old",
    declarations: currentDeclarations,
    financialYear,
    isPostCutoff: pastCutoff,
  });
  const tableWarning = financialYear
    ? taxTableWarning(financialYear, isHr)
    : null;

  const newAnnualTax = newRegimeSim.annualTaxResult.totalAnnualTax;
  const oldAnnualTax = oldRegimeSim.annualTaxResult.totalAnnualTax;
  const newMonthlyTds = newRegimeSim.monthlyTds;
  const oldMonthlyTds = oldRegimeSim.monthlyTds;

  const annualVariance = Math.abs(newAnnualTax - oldAnnualTax);
  const monthlyVariance = Math.abs(newMonthlyTds - oldMonthlyTds);
  const recommendedRegime =
    newAnnualTax < oldAnnualTax
      ? "new"
      : oldAnnualTax < newAnnualTax
        ? "old"
        : "equal";

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {locked && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning-text"
        >
          <Clock className="h-4 w-4 shrink-0" />
          This declaration is locked. Changes closed on{" "}
          {cutoffLabel(financialYear as string, cutoff)}. Ask HR if something
          needs to change.
        </p>
      )}

      {/* Verification Status Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-md border border-border/80 bg-muted/20 p-3.5">
        <div className="space-y-0.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Tax proof check status
          </span>
          <p className="text-xs text-foreground font-medium">
            {changed
              ? null
              : initial.verification_status === "verified"
                ? "All investment proofs have been checked and approved by HR."
                : initial.verification_status === "partially_verified"
                  ? "HR has checked some of your proofs. Pay uses the approved amounts below."
                  : initial.verification_status === "rejected"
                    ? "Submitted investment proofs were rejected by HR. Deductions drop to zero."
                    : "This is your planned declaration. HR has not checked your proofs yet."}
          </p>
          {checked && initial.verification_note && (
            <p className="text-xs text-foreground">
              <span className="font-semibold">HR&apos;s note:</span>{" "}
              {initial.verification_note}
            </p>
          )}
          {changed && (
            <p className="text-xs font-semibold text-warning-text">
              Changed after HR&apos;s check. HR&apos;s approved amounts stay in
              force for the whole form until HR checks again. New or larger
              claims do not count until then.
              {metroWaiting &&
                !isHr &&
                " Pay still uses the metro city choice HR checked."}
            </p>
          )}
        </div>
        <div className="self-start sm:self-auto shrink-0">
          {changed ? (
            <Badge className="border-warning/40 bg-warning/10 text-warning-text gap-1 font-medium">
              <Clock className="h-3 w-3" /> Changed after HR&apos;s check
            </Badge>
          ) : initial.verification_status === "verified" ? (
            <Badge className="border-success/40 bg-success/10 text-success-text gap-1 font-medium">
              <CheckCircle2 className="h-3 w-3" /> Verified by HR
            </Badge>
          ) : initial.verification_status === "partially_verified" ? (
            <Badge className="border-warning/40 bg-warning/10 text-warning-text gap-1 font-medium">
              <Clock className="h-3 w-3" /> Partly verified
            </Badge>
          ) : initial.verification_status === "rejected" ? (
            <Badge variant="destructive" className="gap-1 font-medium">
              <AlertTriangle className="h-3 w-3" /> Proofs rejected
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="border-muted-foreground/30 gap-1 text-muted-foreground font-medium"
            >
              <Clock className="h-3 w-3" /> Waiting for HR check
            </Badge>
          )}
        </div>
      </div>

      {/* Real-time Side-by-Side Tax regime comparison (F-04 / E-01) */}
      <div className="surface p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-border/70">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Tax regime comparison
            </h3>
            <p className="text-xs text-muted-foreground">
              Estimated yearly tax under the new regime and the old regime
            </p>
            {checked && (
              <p className="text-xs text-muted-foreground">
                Old regime figures use the amounts HR approved.
              </p>
            )}
            {!checked && pastCutoff && (
              <p className="text-xs text-muted-foreground">
                The cut-off has passed, so old regime figures count only amounts
                HR approved.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="simSalary" className="text-xs whitespace-nowrap">
              Yearly salary to try (₹):
            </Label>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                ₹
              </span>
              <Input
                id="simSalary"
                inputMode="decimal"
                value={simulatedSalary}
                onChange={(e) => setSimulatedSalary(e.target.value)}
                className="h-8 w-36 pl-6 text-xs"
                placeholder="12,00,000"
                aria-invalid={Boolean(salaryProblem)}
                aria-describedby="simSalary-err"
              />
            </div>
          </div>
        </div>

        <FieldError id="simSalary-err">{salaryProblem}</FieldError>

        {tableWarning && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning-text"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {tableWarning}
          </p>
        )}

        {!salaryProblem && (
          <>
            {/* Side-by-Side Comparison Grid */}
            <div className="grid gap-3 sm:grid-cols-2">
              {/* New regime */}
              <div
                className={`rounded-md border p-3.5 space-y-2.5 transition-colors ${
                  form["regime"] === "new"
                    ? "border-primary bg-primary/5"
                    : "border-border bg-background/50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="text-xs font-semibold text-foreground"
                    title="The new regime is set by Section 115BAC of the Income Tax Act."
                  >
                    New regime
                  </span>
                  {recommendedRegime === "new" && (
                    <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs font-semibold text-success-text">
                      Recommended
                    </span>
                  )}
                </div>

                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Standard deduction:</span>
                    <span className="font-medium text-foreground">
                      ₹
                      {formatNumberIn(
                        newRegimeSim.annualTaxResult.standardDeduction,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Taxable income:</span>
                    <span className="font-medium text-foreground">
                      ₹
                      {formatNumberIn(
                        newRegimeSim.annualTaxResult.netTaxableIncome,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-border/50 pt-1 font-semibold text-foreground">
                    <span>Estimated yearly tax:</span>
                    <span className="text-primary tabular-nums">
                      ₹{formatNumberIn(newAnnualTax)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Monthly TDS:</span>
                    <span className="font-medium tabular-nums">
                      ₹{formatNumberIn(newMonthlyTds)}/mo
                    </span>
                  </div>
                </div>

                {!frozen && (
                  <button
                    type="button"
                    onClick={() => set("regime", "new")}
                    className="w-full text-center text-xs text-primary hover:underline font-medium pt-1 cursor-pointer"
                  >
                    {form["regime"] === "new"
                      ? "✓ Selected"
                      : "Switch to new regime"}
                  </button>
                )}
              </div>

              {/* Old regime */}
              <div
                className={`rounded-md border p-3.5 space-y-2.5 transition-colors ${
                  form["regime"] === "old"
                    ? "border-primary bg-primary/5"
                    : "border-border bg-background/50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-foreground">
                    Old regime
                  </span>
                  {recommendedRegime === "old" && (
                    <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs font-semibold text-success-text">
                      Recommended
                    </span>
                  )}
                </div>

                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Total deductions:</span>
                    <span className="font-medium text-foreground">
                      ₹
                      {formatNumberIn(
                        oldRegimeSim.annualTaxResult.totalDeductions,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Taxable income:</span>
                    <span className="font-medium text-foreground">
                      ₹
                      {formatNumberIn(
                        oldRegimeSim.annualTaxResult.netTaxableIncome,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-border/50 pt-1 font-semibold text-foreground">
                    <span>Estimated yearly tax:</span>
                    <span className="text-primary tabular-nums">
                      ₹{formatNumberIn(oldAnnualTax)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Monthly TDS:</span>
                    <span className="font-medium tabular-nums">
                      ₹{formatNumberIn(oldMonthlyTds)}/mo
                    </span>
                  </div>
                </div>

                {!frozen && (
                  <button
                    type="button"
                    onClick={() => set("regime", "old")}
                    className="w-full text-center text-xs text-primary hover:underline font-medium pt-1 cursor-pointer"
                  >
                    {form["regime"] === "old"
                      ? "✓ Selected"
                      : "Switch to old regime"}
                  </button>
                )}
              </div>
            </div>

            {/* Variance Summary Callout */}
            <div className="rounded-md bg-muted/40 border border-border/60 p-2.5 text-xs text-muted-foreground">
              {recommendedRegime === "new" ? (
                <p>
                  <strong className="text-foreground">Comparison:</strong> The
                  new regime (with the ₹75,000 standard deduction) saves{" "}
                  <strong className="text-foreground">
                    ₹{formatNumberIn(annualVariance)}
                  </strong>{" "}
                  in annual tax (~
                  <strong className="text-foreground">
                    ₹{formatNumberIn(monthlyVariance)}/mo
                  </strong>{" "}
                  TDS difference) over the old regime.
                </p>
              ) : recommendedRegime === "old" ? (
                <p>
                  <strong className="text-foreground">Comparison:</strong> The
                  old regime saves{" "}
                  <strong className="text-foreground">
                    ₹{formatNumberIn(annualVariance)}
                  </strong>{" "}
                  in annual tax (~
                  <strong className="text-foreground">
                    ₹{formatNumberIn(monthlyVariance)}/mo
                  </strong>{" "}
                  TDS difference) with your declared investments.
                </p>
              ) : (
                <p>
                  <strong className="text-foreground">Comparison:</strong> Both
                  regimes give the same tax for this salary.
                </p>
              )}
            </div>
          </>
        )}
      </div>

      <fieldset className="space-y-2" disabled={frozen}>
        <legend className="text-sm font-semibold">Tax regime</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {REGIMES.map(([value, title, text]) => (
            <label
              key={value}
              className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"
            >
              <input
                type="radio"
                name="regime"
                value={value}
                checked={form["regime"] === value}
                onChange={() => set("regime", value)}
                className="mt-1"
              />
              <span>
                <span className="block font-medium">{title}</span>
                <span className="block text-xs text-muted-foreground">
                  {text}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {old ? (
        <fieldset className="space-y-4" disabled={frozen}>
          <legend className="text-sm font-semibold">
            Investments and deductions for the year
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {AMOUNT_FIELDS.map(({ key, label, hint }) => {
              const verifiedKey = VERIFIED_KEYS[key];
              const verifiedAmount = Number(initial[verifiedKey] ?? 0);
              return (
                <div key={key} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor={key}>{label}</Label>
                    {(verifiedAmount > 0 || (!changed && initial[key] > 0)) &&
                      checked && (
                        <span className="text-xs font-semibold text-success-text">
                          Verified by HR: ₹{formatNumberIn(verifiedAmount)}
                        </span>
                      )}
                  </div>
                  <Input
                    id={key}
                    inputMode="decimal"
                    value={String(form[key] ?? 0)}
                    onChange={(e) => set(key, e.target.value)}
                    onBlur={() => blurAmount(key)}
                    aria-invalid={Boolean(touched[key] && fieldErrors[key])}
                    aria-describedby={`${key}-hint ${key}-err`}
                  />
                  <p
                    id={`${key}-hint`}
                    className="text-xs text-muted-foreground"
                  >
                    {hint}
                  </p>
                  <FieldError id={`${key}-err`}>
                    {touched[key] ? fieldErrors[key] : null}
                  </FieldError>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="annual_rent_paid">Annual rent paid</Label>
                {checked &&
                  (changed
                    ? Number(initial.annual_rent_paid_verified ?? 0) > 0
                    : initial.annual_rent_paid > 0) && (
                    <span className="text-xs font-semibold text-success-text">
                      Verified by HR: ₹
                      {formatNumberIn(
                        Number(initial.annual_rent_paid_verified ?? 0),
                      )}
                    </span>
                  )}
              </div>
              <Input
                id="annual_rent_paid"
                inputMode="decimal"
                value={String(form["annual_rent_paid"] ?? 0)}
                onChange={(e) => set("annual_rent_paid", e.target.value)}
                onBlur={() => blurAmount("annual_rent_paid")}
                aria-invalid={Boolean(
                  touched["annual_rent_paid"] &&
                  fieldErrors["annual_rent_paid"],
                )}
                aria-describedby="annual_rent_paid-hint annual_rent_paid-err"
              />
              <p
                id="annual_rent_paid-hint"
                className="text-xs text-muted-foreground"
              >
                Rent for the full year, April to March. The HRA exemption uses
                only the months you are paid here.
              </p>
              {/* Ticks saved before these cities counted are still off. */}
              {financialYear === "2026-27" &&
                form["metro_city"] !== true &&
                amountOf(form["annual_rent_paid"]) > 0 && (
                  <p className="text-xs text-warning-text">
                    {allOf.format(HRA_CITIES_ADDED_2026_27)} now count as metro
                    cities. If the rented home is in one, the box below should
                    be ticked.
                  </p>
                )}
              <FieldError id="annual_rent_paid-err">
                {touched["annual_rent_paid"]
                  ? fieldErrors["annual_rent_paid"]
                  : null}
              </FieldError>
            </div>
            <div className="space-y-1">
              <Label htmlFor="landlord_pan">Landlord PAN</Label>
              <Input
                id="landlord_pan"
                value={String(form["landlord_pan"] ?? "")}
                onChange={(e) =>
                  set("landlord_pan", e.target.value.toUpperCase())
                }
                maxLength={10}
              />
              <p className="text-xs text-muted-foreground">
                Needed when rent is over 1,00,000 a year.
              </p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form["metro_city"] === true}
              onChange={(e) => set("metro_city", e.target.checked)}
            />
            I live in a metro city ({anyOf.format(hraHalfCities(financialYear))}
            )
          </label>
        </fieldset>
      ) : (
        <p className="text-xs text-muted-foreground">
          The new regime allows the standard deduction only, so there is nothing
          else to declare.
        </p>
      )}

      {/* Proof Documents Section */}
      <div className="surface p-4 space-y-4">
        <div className="border-b pb-2">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <FileText className="h-4 w-4 text-primary" />
            Investment proof documents
          </h3>
          <p className="text-xs text-muted-foreground">
            Attach receipts, premium certificates or rent agreements for HR to
            check.
          </p>
        </div>

        {/* Existing Documents List */}
        <div className="space-y-2">
          {proofDocs.length === 0 ? (
            <p className="text-xs text-muted-foreground italic py-1">
              No proof documents attached yet.
            </p>
          ) : (
            <div className="divide-y rounded-md border text-xs">
              {proofDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between p-2.5 gap-2"
                >
                  <div className="space-y-0.5">
                    <div className="font-medium text-foreground flex items-center gap-1.5">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono font-semibold uppercase">
                        {doc.section}
                      </span>
                      <span>{doc.fileName}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Uploaded: {formatDateIst(doc.uploadedAt)}
                      {doc.amount !== undefined && doc.amount > 0 && (
                        <span className="ml-2 font-medium text-foreground">
                          • Claimed: ₹{formatNumberIn(doc.amount)}
                        </span>
                      )}
                    </div>
                  </div>
                  {doc.fileUrl && !/^(https?:|data:)/i.test(doc.fileUrl) && (
                    <button
                      type="button"
                      onClick={() => void openProof(doc.fileUrl)}
                      className="text-xs text-primary font-medium hover:underline flex items-center gap-1 shrink-0"
                    >
                      View or download
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Proof Upload Form (allowed for own declaration, until the cutoff) */}
        {!frozen && (
          <div className="rounded-md border border-dashed border-border/80 bg-muted/20 p-3 space-y-3">
            <h4 className="text-xs font-semibold text-foreground flex items-center gap-1">
              <UploadCloud className="h-3.5 w-3.5 text-primary" /> Attach a new
              investment proof
            </h4>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="proof-section" className="text-xs">
                  Deduction section
                </Label>
                <select
                  id="proof-section"
                  value={uploadSection}
                  onChange={(e) => setUploadSection(e.target.value)}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  <option value="section_80c">Section 80C</option>
                  <option value="section_80d">Section 80D</option>
                  <option value="section_80ccd_1b">Section 80CCD(1B)</option>
                  <option value="section_80e">Section 80E</option>
                  <option value="section_80g">Section 80G</option>
                  <option value="section_80tta">Section 80TTA</option>
                  <option value="section_24b">Section 24(b)</option>
                  <option value="annual_rent_paid">Rent / HRA</option>
                  <option value="other_exemptions">Other exemptions</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="proof-amount" className="text-xs">
                  Claimed amount (₹)
                </Label>
                <Input
                  id="proof-amount"
                  inputMode="decimal"
                  placeholder="For example 50,000"
                  className="h-8 text-xs"
                  value={uploadAmount}
                  onChange={(e) => setUploadAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="proof-file" className="text-xs">
                  Document file
                </Label>
                <Input
                  id="proof-file"
                  type="file"
                  className="h-8 text-xs cursor-pointer file:cursor-pointer"
                  onChange={handleFileSelection}
                />
                <p className="text-xs text-muted-foreground">
                  PDF, PNG or JPG, up to 3 MB.
                </p>
              </div>
            </div>
            {uploadFileName && (
              <p className="text-xs text-muted-foreground">
                Selected:{" "}
                <span className="font-medium text-foreground">
                  {uploadFileName}
                </span>
              </p>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isUploadingProof || !uploadFileName || !uploadFile}
              onClick={handleUploadProof}
              className="text-xs h-8"
            >
              {isUploadingProof ? "Uploading..." : "Attach Proof"}
            </Button>
          </div>
        )}
      </div>

      {/* HR Audit & Investment Verification Panel */}
      {isHr && readOnly && (
        <div className="rounded-md border border-primary/30 bg-primary/5 p-4 space-y-4">
          <div className="border-b border-primary/20 pb-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-primary" />
                HR check of investment proofs
              </h3>
              <p className="text-xs text-muted-foreground">
                Check the uploaded receipts and approve the amounts that are
                correct. Pay uses them from the next calculation.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs self-start sm:self-auto"
              onClick={() => {
                setHrVerified(
                  Object.fromEntries(
                    MONEY_KEYS.map((key) => [key, String(amountOf(form[key]))]),
                  ),
                );
                toast.info("Populated with declared amounts");
              }}
            >
              Copy declared amounts
            </Button>
          </div>

          {metroWaiting && (
            <p className="text-xs text-warning-text">
              {`Metro city tick changed after your check: now ${initial.metro_city ? "ticked" : "not ticked"}. Pay uses the earlier choice until you check again.`}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            {AMOUNT_FIELDS.map(({ key, label }) => (
              <div key={key} className="space-y-1">
                <Label
                  htmlFor={`hr-${key}`}
                  className="text-xs flex justify-between"
                >
                  <span>{label} approved:</span>
                  <span className="text-muted-foreground font-normal">
                    Decl: ₹{formatNumberIn(amountOf(form[key]))}
                  </span>
                </Label>
                <Input
                  id={`hr-${key}`}
                  inputMode="decimal"
                  className="h-8 text-xs font-mono"
                  value={hrVerified[key] ?? "0"}
                  onChange={(e) =>
                    setHrVerified((prev) => ({
                      ...prev,
                      [key]: e.target.value,
                    }))
                  }
                  aria-invalid={Boolean(amountProblem(hrVerified[key] ?? 0))}
                  aria-describedby={`hr-${key}-err`}
                />
                <FieldError id={`hr-${key}-err`}>
                  {amountProblem(hrVerified[key] ?? 0)}
                </FieldError>
                {overApproved(key)}
              </div>
            ))}
            <div className="space-y-1">
              <Label htmlFor="hr-rent" className="text-xs flex justify-between">
                <span>Rent approved:</span>
                <span className="text-muted-foreground font-normal">
                  Decl: ₹{formatNumberIn(amountOf(form["annual_rent_paid"]))}
                </span>
              </Label>
              <Input
                id="hr-rent"
                inputMode="decimal"
                className="h-8 text-xs font-mono"
                value={hrVerified["annual_rent_paid"] ?? "0"}
                onChange={(e) =>
                  setHrVerified((prev) => ({
                    ...prev,
                    annual_rent_paid: e.target.value,
                  }))
                }
                aria-invalid={Boolean(
                  amountProblem(hrVerified["annual_rent_paid"] ?? 0),
                )}
                aria-describedby="hr-rent-err"
              />
              <FieldError id="hr-rent-err">
                {amountProblem(hrVerified["annual_rent_paid"] ?? 0)}
              </FieldError>
              {overApproved("annual_rent_paid")}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="hr-audit-note" className="text-xs">
              Note to the employee (optional)
            </Label>
            <Input
              id="hr-audit-note"
              maxLength={300}
              placeholder="e.g. Verified LIC receipt and health insurance statement."
              className="h-8 text-xs"
              value={hrNote}
              onChange={(e) => setHrNote(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-primary/20">
            <Button
              type="button"
              size="sm"
              disabled={isVerifying}
              onClick={() => submitHrVerification("verified")}
              className="text-xs h-8"
            >
              {isVerifying ? "Saving..." : "Approve and mark verified"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isVerifying}
              onClick={() => submitHrVerification("partially_verified")}
              className="border-warning/40 text-warning-text hover:bg-warning/10 text-xs h-8"
            >
              Partly verify
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={isVerifying}
              onClick={() => submitHrVerification("rejected")}
              className="text-xs h-8"
            >
              Reject proofs
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      {!frozen && (
        <Button
          type="submit"
          loading={saving}
          disabled={saving || (saved && !dirty)}
        >
          Save declaration
        </Button>
      )}
    </form>
  );
}
