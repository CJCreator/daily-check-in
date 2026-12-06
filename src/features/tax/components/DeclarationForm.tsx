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
import { Label } from "@/components/ui/label";
import {
  normalizeDeclaration,
  type DeclarationFields,
} from "@/lib/tax-declarations";
import {
  calculateProjectedMonthlyTds,
  type TaxDeclarations,
  type TaxProofDocument,
} from "@/lib/tax";
import { getTodayInIst } from "@/lib/timezone";
import {
  cutoffLabel,
  getTaxProofLink,
  isDeclarationLocked,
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
}

export function DeclarationForm({
  initial,
  readOnly,
  saving,
  onSave,
  financialYear,
  cutoff,
  employeeId,
  isHr,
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
  const [baseline, setBaseline] = useState(() => JSON.stringify(form));
  const [simulatedSalary, setSimulatedSalary] = useState<string>("1200000");
  const old = form["regime"] === "old";
  // After the company's tax cutoff (IST, default 15 Feb) the owner can no longer change anything.
  // The server enforces it too.
  const locked =
    !readOnly &&
    Boolean(financialYear) &&
    isDeclarationLocked(financialYear as string, getTodayInIst(), cutoff);
  const frozen = readOnly || locked;
  useUnsavedChangesWarning(!frozen && JSON.stringify(form) !== baseline);

  // Proof documents state
  const [proofDocs, setProofDocs] = useState<TaxProofDocument[]>(
    () => initial.proof_documents ?? [],
  );
  const [uploadSection, setUploadSection] = useState<string>("section_80c");
  const [uploadAmount, setUploadAmount] = useState<string>("");
  const [uploadFileName, setUploadFileName] = useState<string>("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isUploadingProof, setIsUploadingProof] = useState<boolean>(false);

  // HR verification state
  const [hrVerified, setHrVerified] = useState<Record<string, number>>(() => ({
    section_80c:
      Number(initial.section_80c_verified ?? 0) > 0
        ? Number(initial.section_80c_verified)
        : Number(initial.section_80c ?? 0),
    section_80d:
      Number(initial.section_80d_verified ?? 0) > 0
        ? Number(initial.section_80d_verified)
        : Number(initial.section_80d ?? 0),
    section_80ccd_1b:
      Number(initial.section_80ccd_1b_verified ?? 0) > 0
        ? Number(initial.section_80ccd_1b_verified)
        : Number(initial.section_80ccd_1b ?? 0),
    section_80e:
      Number(initial.section_80e_verified ?? 0) > 0
        ? Number(initial.section_80e_verified)
        : Number(initial.section_80e ?? 0),
    section_80g:
      Number(initial.section_80g_verified ?? 0) > 0
        ? Number(initial.section_80g_verified)
        : Number(initial.section_80g ?? 0),
    section_80tta:
      Number(initial.section_80tta_verified ?? 0) > 0
        ? Number(initial.section_80tta_verified)
        : Number(initial.section_80tta ?? 0),
    section_24b:
      Number(initial.section_24b_verified ?? 0) > 0
        ? Number(initial.section_24b_verified)
        : Number(initial.section_24b ?? 0),
    annual_rent_paid:
      Number(initial.annual_rent_paid_verified ?? 0) > 0
        ? Number(initial.annual_rent_paid_verified)
        : Number(initial.annual_rent_paid ?? 0),
    other_exemptions:
      Number(initial.other_exemptions_verified ?? 0) > 0
        ? Number(initial.other_exemptions_verified)
        : Number(initial.other_exemptions ?? 0),
  }));
  const [hrNote, setHrNote] = useState<string>("");
  const [isVerifying, setIsVerifying] = useState<boolean>(false);

  function set(key: string, value: string | boolean) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function submit() {
    try {
      const declaration = normalizeDeclaration(form);
      setError(null);
      const snapshot = JSON.stringify(form);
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
    setUploadFileName(file.name);
    setUploadFile(file);
  }

  async function openProof(path: string) {
    try {
      const res = await getTaxProofLinkFn({
        data: { path, employeeId: employeeId ?? null },
      });
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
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
      const parsedAmount = Number(uploadAmount);
      const hasAmount = Boolean(uploadAmount && !Number.isNaN(parsedAmount));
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
    } catch (err: any) {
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
          : hrVerified;

      const trimmedNote = hrNote.trim();
      await verifyTaxDeclarationFn({
        data: {
          employeeId,
          financialYear,
          verifiedAmounts: amounts,
          verificationStatus: status,
          ...(trimmedNote ? { note: trimmedNote } : {}),
        },
      });
      toast.success(
        `Tax declaration ${status === "verified" ? "verified" : status === "partially_verified" ? "partially verified" : "rejected"} successfully.`,
      );
      queryClient.invalidateQueries({ queryKey: ["tax-declaration"] });
    } catch (err: any) {
      toastError(err, "Failed to update verification status.");
    } finally {
      setIsVerifying(false);
    }
  }

  // Real-time tax regime simulation
  const annualGross = Math.max(0, Number(simulatedSalary) || 0);
  const monthlyGross = Math.round(annualGross / 12);

  const currentDeclarations: Partial<TaxDeclarations> = {
    regime: "old",
    section_80c: Number(form["section_80c"] || 0),
    section_80d: Number(form["section_80d"] || 0),
    section_80ccd_1b: Number(form["section_80ccd_1b"] || 0),
    section_80e: Number(form["section_80e"] || 0),
    section_80g: Number(form["section_80g"] || 0),
    section_80tta: Number(form["section_80tta"] || 0),
    section_24b: Number(form["section_24b"] || 0),
    annual_rent_paid: Number(form["annual_rent_paid"] || 0),
    metro_city: Boolean(form["metro_city"]),
    other_exemptions: Number(form["other_exemptions"] || 0),
  };

  const newRegimeSim = calculateProjectedMonthlyTds({
    ytdGross: 0,
    ytdTdsDeducted: 0,
    currentMonthGross: monthlyGross,
    monthsCompleted: 0,
    regime: "new",
  });

  const oldRegimeSim = calculateProjectedMonthlyTds({
    ytdGross: 0,
    ytdTdsDeducted: 0,
    currentMonthGross: monthlyGross,
    monthsCompleted: 0,
    regime: "old",
    declarations: currentDeclarations,
  });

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
      {/* Verification Status Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-md border border-border/80 bg-muted/20 p-3.5">
        <div className="space-y-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Tax Investment Verification Status
          </span>
          <p className="text-xs text-foreground font-medium">
            {initial.verification_status === "verified"
              ? "All investment proofs have been audited and approved by HR."
              : initial.verification_status === "partially_verified"
                ? "Some investment proofs have been audited. See approved amounts below."
                : initial.verification_status === "rejected"
                  ? "Submitted investment proofs were rejected by HR. Deductions drop to zero."
                  : "Provisional planned declaration. Awaiting HR audit of investment proofs."}
          </p>
        </div>
        <div className="self-start sm:self-auto shrink-0">
          {initial.verification_status === "verified" ? (
            <Badge className="border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 gap-1 font-medium">
              <CheckCircle2 className="h-3 w-3" /> Verified by HR
            </Badge>
          ) : initial.verification_status === "partially_verified" ? (
            <Badge className="border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300 gap-1 font-medium">
              <Clock className="h-3 w-3" /> Partially Verified
            </Badge>
          ) : initial.verification_status === "rejected" ? (
            <Badge variant="destructive" className="gap-1 font-medium">
              <AlertTriangle className="h-3 w-3" /> Proofs Rejected
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="border-muted-foreground/30 gap-1 text-muted-foreground font-medium"
            >
              <Clock className="h-3 w-3" /> Pending HR Audit
            </Badge>
          )}
        </div>
      </div>

      {/* Real-time Side-by-Side Tax Regime Simulator (F-04 / E-01) */}
      <div className="rounded-md border border-border bg-card p-4 space-y-4 shadow-none">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-border/70">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Tax Regime Simulator
            </h3>
            <p className="text-xs text-muted-foreground">
              Real-time projection under Section 115BAC (New Regime) vs. Old
              Regime
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="simSalary" className="text-xs whitespace-nowrap">
              Simulated Gross:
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
              />
            </div>
          </div>
        </div>

        {/* Side-by-Side Comparison Grid */}
        <div className="grid gap-3 sm:grid-cols-2">
          {/* Section 115BAC - New Regime */}
          <div
            className={`rounded-md border p-3.5 space-y-2.5 transition-colors ${
              form["regime"] === "new"
                ? "border-primary bg-primary/5"
                : "border-border bg-background/50"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Section 115BAC (New Regime)
              </span>
              {recommendedRegime === "new" && (
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                  Recommended
                </span>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Standard Deduction:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {formatNumberIn(
                    newRegimeSim.annualTaxResult.standardDeduction,
                  )}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Net Taxable Income:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {formatNumberIn(
                    newRegimeSim.annualTaxResult.netTaxableIncome,
                  )}
                </span>
              </div>
              <div className="flex justify-between border-t border-border/50 pt-1 font-semibold text-foreground">
                <span>Projected Annual Tax:</span>
                <span className="text-primary tabular-nums">
                  ₹{formatNumberIn(newAnnualTax)}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-muted-foreground">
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
                  ? "✓ Currently Selected"
                  : "Switch to New Regime"}
              </button>
            )}
          </div>

          {/* Old Regime */}
          <div
            className={`rounded-md border p-3.5 space-y-2.5 transition-colors ${
              form["regime"] === "old"
                ? "border-primary bg-primary/5"
                : "border-border bg-background/50"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Old Regime
              </span>
              {recommendedRegime === "old" && (
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                  Recommended
                </span>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Total Deductions:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {formatNumberIn(oldRegimeSim.annualTaxResult.totalDeductions)}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Net Taxable Income:</span>
                <span className="font-medium text-foreground">
                  ₹
                  {formatNumberIn(
                    oldRegimeSim.annualTaxResult.netTaxableIncome,
                  )}
                </span>
              </div>
              <div className="flex justify-between border-t border-border/50 pt-1 font-semibold text-foreground">
                <span>Projected Annual Tax:</span>
                <span className="text-primary tabular-nums">
                  ₹{formatNumberIn(oldAnnualTax)}
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-muted-foreground">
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
                  ? "✓ Currently Selected"
                  : "Switch to Old Regime"}
              </button>
            )}
          </div>
        </div>

        {/* Variance Summary Callout */}
        <div className="rounded-md bg-muted/40 border border-border/60 p-2.5 text-xs text-muted-foreground">
          {recommendedRegime === "new" ? (
            <p>
              <strong className="text-foreground">Variance Insight:</strong>{" "}
              Section 115BAC (New Regime with ₹75k standard deduction) saves{" "}
              <strong className="text-foreground">
                ₹{formatNumberIn(annualVariance)}
              </strong>{" "}
              in annual tax (~
              <strong className="text-foreground">
                ₹{formatNumberIn(monthlyVariance)}/mo
              </strong>{" "}
              TDS variance) over Old Regime.
            </p>
          ) : recommendedRegime === "old" ? (
            <p>
              <strong className="text-foreground">Variance Insight:</strong> Old
              Regime saves{" "}
              <strong className="text-foreground">
                ₹{formatNumberIn(annualVariance)}
              </strong>{" "}
              in annual tax (~
              <strong className="text-foreground">
                ₹{formatNumberIn(monthlyVariance)}/mo
              </strong>{" "}
              TDS variance) with your declared investments.
            </p>
          ) : (
            <p>
              <strong className="text-foreground">Variance Insight:</strong>{" "}
              Both regimes yield identical tax liability (₹0) for this simulated
              income level.
            </p>
          )}
        </div>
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
                    {verifiedAmount > 0 && (
                      <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                        Verified by HR: ₹{formatNumberIn(verifiedAmount)}
                      </span>
                    )}
                  </div>
                  <Input
                    id={key}
                    inputMode="decimal"
                    value={String(form[key] ?? 0)}
                    onChange={(e) => set(key, e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">{hint}</p>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="annual_rent_paid">Annual rent paid</Label>
                {Number(initial.annual_rent_paid_verified ?? 0) > 0 && (
                  <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                    Verified by HR: ₹
                    {formatNumberIn(Number(initial.annual_rent_paid_verified))}
                  </span>
                )}
              </div>
              <Input
                id="annual_rent_paid"
                inputMode="decimal"
                value={String(form["annual_rent_paid"] ?? 0)}
                onChange={(e) => set("annual_rent_paid", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Used for the HRA exemption.
              </p>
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
            I live in a metro city (Delhi, Mumbai, Kolkata or Chennai)
          </label>
        </fieldset>
      ) : (
        <p className="text-xs text-muted-foreground">
          The new regime allows the standard deduction only, so there is nothing
          else to declare.
        </p>
      )}

      {/* Proof Documents Section */}
      <div className="rounded-md border border-border bg-card p-4 space-y-4">
        <div className="border-b pb-2">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <FileText className="h-4 w-4 text-primary" />
            Investment Proof Documents
          </h3>
          <p className="text-xs text-muted-foreground">
            Attach documentary evidence (receipts, premium certificates, rent
            agreements) for HR audit.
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
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono font-semibold uppercase">
                        {doc.section}
                      </span>
                      <span>{doc.fileName}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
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
                      View / Download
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
              <UploadCloud className="h-3.5 w-3.5 text-primary" /> Attach New
              Investment Proof
            </h4>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="proof-section" className="text-xs">
                  Deduction Section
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
                  <option value="other_exemptions">Other Exemptions</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="proof-amount" className="text-xs">
                  Claimed Amount (₹)
                </Label>
                <Input
                  id="proof-amount"
                  inputMode="decimal"
                  placeholder="e.g. 50,000"
                  className="h-8 text-xs"
                  value={uploadAmount}
                  onChange={(e) => setUploadAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="proof-file" className="text-xs">
                  Select Document File
                </Label>
                <Input
                  id="proof-file"
                  type="file"
                  className="h-8 text-xs cursor-pointer file:cursor-pointer"
                  onChange={handleFileSelection}
                />
              </div>
            </div>
            {uploadFileName && (
              <p className="text-[11px] text-muted-foreground">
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
                HR Investment Proof Audit & Verification
              </h3>
              <p className="text-xs text-muted-foreground">
                Audit uploaded receipts and approve verified deductions for TDS
                shortfall recovery.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs self-start sm:self-auto"
              onClick={() => {
                setHrVerified({
                  section_80c: Number(form["section_80c"] || 0),
                  section_80d: Number(form["section_80d"] || 0),
                  section_80ccd_1b: Number(form["section_80ccd_1b"] || 0),
                  section_80e: Number(form["section_80e"] || 0),
                  section_80g: Number(form["section_80g"] || 0),
                  section_80tta: Number(form["section_80tta"] || 0),
                  section_24b: Number(form["section_24b"] || 0),
                  annual_rent_paid: Number(form["annual_rent_paid"] || 0),
                  other_exemptions: Number(form["other_exemptions"] || 0),
                });
                toast.info("Populated with declared amounts");
              }}
            >
              Copy Declared Amounts
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {AMOUNT_FIELDS.map(({ key, label }) => (
              <div key={key} className="space-y-1">
                <Label
                  htmlFor={`hr-${key}`}
                  className="text-xs flex justify-between"
                >
                  <span>{label} Verified:</span>
                  <span className="text-muted-foreground font-normal">
                    Decl: ₹{formatNumberIn(Number(form[key] || 0))}
                  </span>
                </Label>
                <Input
                  id={`hr-${key}`}
                  inputMode="decimal"
                  className="h-8 text-xs font-mono"
                  value={String(hrVerified[key] ?? 0)}
                  onChange={(e) =>
                    setHrVerified((prev) => ({
                      ...prev,
                      [key]: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </div>
            ))}
            <div className="space-y-1">
              <Label htmlFor="hr-rent" className="text-xs flex justify-between">
                <span>Rent Verified:</span>
                <span className="text-muted-foreground font-normal">
                  Decl: ₹{formatNumberIn(Number(form["annual_rent_paid"] || 0))}
                </span>
              </Label>
              <Input
                id="hr-rent"
                inputMode="decimal"
                className="h-8 text-xs font-mono"
                value={String(hrVerified["annual_rent_paid"] ?? 0)}
                onChange={(e) =>
                  setHrVerified((prev) => ({
                    ...prev,
                    annual_rent_paid: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="hr-audit-note" className="text-xs">
              Audit Note (Optional)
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
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-8"
            >
              {isVerifying ? "Saving..." : "Approve & Mark Verified"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isVerifying}
              onClick={() => submitHrVerification("partially_verified")}
              className="border-amber-500 text-amber-800 hover:bg-amber-50 dark:text-amber-300 text-xs h-8"
            >
              Partially Verify
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={isVerifying}
              onClick={() => submitHrVerification("rejected")}
              className="text-xs h-8"
            >
              Reject Proofs
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
      {locked && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <Clock className="h-4 w-4 shrink-0" />
          This declaration is locked. Changes closed on{" "}
          {cutoffLabel(financialYear as string, cutoff)}. Ask HR if something
          needs to change.
        </p>
      )}
      {!frozen && (
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save declaration"}
        </Button>
      )}
    </form>
  );
}
