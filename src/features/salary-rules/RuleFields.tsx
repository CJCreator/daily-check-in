import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  PayDivisorStrategy,
  RuleParams,
  WeekOffPattern,
} from "@/lib/payroll";

import { PtStateRulesSection } from "./PtStateRulesSection";

const WEEKDAY_LABELS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

export function RuleFields({
  value,
  onChange,
  idPrefix,
  isOrg = false,
}: {
  value: RuleParams;
  onChange: (next: RuleParams) => void;
  idPrefix: string;
  isOrg?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-days`}>Standard days per period</Label>
          <Input
            id={`${idPrefix}-days`}
            type="number"
            min={1}
            step="0.5"
            value={value.standard_days_per_period}
            onChange={(e) =>
              onChange({
                ...value,
                standard_days_per_period: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-cl`}>Casual leave allowance (mo)</Label>
          <Input
            id={`${idPrefix}-cl`}
            type="number"
            min={0}
            step="0.5"
            value={value.cl_monthly_allowance}
            onChange={(e) =>
              onChange({
                ...value,
                cl_monthly_allowance: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-la`}>Late arrivals per LOP day</Label>
          <Input
            id={`${idPrefix}-la`}
            type="number"
            min={1}
            step="1"
            value={value.late_arrivals_per_lop}
            onChange={(e) =>
              onChange({
                ...value,
                late_arrivals_per_lop: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-basic`}>Basic Wage Ratio (%)</Label>
          <Input
            id={`${idPrefix}-basic`}
            type="number"
            min={10}
            max={100}
            step="1"
            value={value.basic_percentage}
            onChange={(e) =>
              onChange({ ...value, basic_percentage: Number(e.target.value) })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-pt`}>Professional Tax (₹)</Label>
          <Input
            id={`${idPrefix}-pt`}
            type="number"
            min={0}
            step="10"
            value={value.pt_amount}
            onChange={(e) =>
              onChange({ ...value, pt_amount: Number(e.target.value) })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-pt-thresh`}>
            PT Gross Threshold (₹)
          </Label>
          <Input
            id={`${idPrefix}-pt-thresh`}
            type="number"
            min={0}
            step="500"
            value={value.pt_threshold_gross}
            onChange={(e) =>
              onChange({ ...value, pt_threshold_gross: Number(e.target.value) })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-carry`}>
            Max CL Carry Forward (days)
          </Label>
          <Input
            id={`${idPrefix}-carry`}
            type="number"
            min={0}
            step="1"
            value={value.max_cl_carry_forward}
            onChange={(e) =>
              onChange({
                ...value,
                max_cl_carry_forward: Number(e.target.value),
              })
            }
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${idPrefix}-weekoff`}>Week-Off Schedule</Label>
          <Select
            value={value.week_off_pattern}
            onValueChange={(val) =>
              onChange({ ...value, week_off_pattern: val as WeekOffPattern })
            }
          >
            <SelectTrigger id={`${idPrefix}-weekoff`} className="h-9">
              <SelectValue placeholder="Select week-off pattern" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="five_day">
                5-Day Week (Saturday & Sunday off)
              </SelectItem>
              <SelectItem value="six_day">
                6-Day Week (Sunday only off)
              </SelectItem>
              <SelectItem value="alternate_saturday">
                Alternate Saturdays (2nd & 4th Sat + all Sundays)
              </SelectItem>
              <SelectItem value="custom">Custom</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-divisor`}>Pay Divisor Strategy</Label>
          <Select
            value={value.pay_divisor_strategy || "fixed_standard_days"}
            onValueChange={(val) =>
              onChange({
                ...value,
                pay_divisor_strategy: val as PayDivisorStrategy,
              })
            }
          >
            <SelectTrigger id={`${idPrefix}-divisor`} className="h-9">
              <SelectValue placeholder="Select divisor strategy" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fixed_standard_days">
                Fixed Standard Days (e.g. 30)
              </SelectItem>
              <SelectItem value="actual_calendar_days">
                Actual Calendar Days (28–31)
              </SelectItem>
              <SelectItem value="actual_working_days">
                Actual Working Days (excl. Week-offs/Holidays)
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-cutoff`}>Payroll Cut-off Day</Label>
          <Input
            id={`${idPrefix}-cutoff`}
            type="number"
            min={0}
            max={31}
            step="1"
            placeholder="0 for Month-End"
            value={value.payroll_cutoff_day ?? 0}
            onChange={(e) =>
              onChange({
                ...value,
                payroll_cutoff_day: Number(e.target.value),
              })
            }
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-hra`}>HRA Ratio (% of Basic)</Label>
          <Input
            id={`${idPrefix}-hra`}
            type="number"
            min={0}
            max={100}
            step="1"
            value={value.hra_percentage ?? 40}
            onChange={(e) =>
              onChange({
                ...value,
                hra_percentage: Number(e.target.value),
              })
            }
          />
        </div>

        {value.week_off_pattern === "custom" && (
          <div className="space-y-1.5 sm:col-span-3">
            {/* D12: custom week-off days are configurable in the UI and
                persisted to custom_week_off_days. */}
            <Label>Custom Week-Off Days</Label>
            <div className="flex flex-wrap gap-3">
              {WEEKDAY_LABELS.map((day) => {
                const checked = (value.custom_week_off_days ?? []).includes(
                  day.value,
                );
                return (
                  <label
                    key={day.value}
                    className="flex items-center gap-1.5 text-sm"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(next) => {
                        const current = value.custom_week_off_days ?? [];
                        const nextDays = next
                          ? [...current, day.value].sort()
                          : current.filter((d) => d !== day.value);
                        onChange({ ...value, custom_week_off_days: nextDays });
                      }}
                    />
                    {day.label}
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-1.5 sm:col-span-3 border-t pt-3">
          <div className="flex items-center justify-between">
            <Label>
              {isOrg
                ? "Company default PT slabs (used when a person's work state is not set up)"
                : "Default PT slabs for this team (used when a person's work state is not set up)"}
            </Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                const existing = value.pt_slabs ?? [];
                onChange({
                  ...value,
                  pt_slabs: [
                    ...existing,
                    { min_gross: 0, max_gross: null, amount: 200 },
                  ],
                });
              }}
            >
              + Add Slab
            </Button>
          </div>
          {!value.pt_slabs || value.pt_slabs.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No custom slabs set. Using legacy flat PT threshold (₹
              {value.pt_threshold_gross}) and amount (₹{value.pt_amount}).
            </p>
          ) : (
            <div className="space-y-2">
              {value.pt_slabs.map((slab, idx) => (
                <div
                  key={idx}
                  className="p-2.5 border rounded-md space-y-2 bg-muted/20"
                >
                  <div className="flex items-center gap-2 text-sm">
                    <div className="flex-1">
                      <Label className="text-xs text-muted-foreground">
                        Min Gross (₹)
                      </Label>
                      <Input
                        type="number"
                        placeholder="Min Gross"
                        value={slab.min_gross}
                        onChange={(e) => {
                          const next = [...(value.pt_slabs ?? [])];
                          next[idx] = {
                            ...slab,
                            min_gross: Number(e.target.value),
                          };
                          onChange({ ...value, pt_slabs: next });
                        }}
                      />
                    </div>
                    <span className="mt-4">to</span>
                    <div className="flex-1">
                      <Label className="text-xs text-muted-foreground">
                        Max Gross (empty for ∞)
                      </Label>
                      <Input
                        type="number"
                        placeholder="Max Gross"
                        value={slab.max_gross ?? ""}
                        onChange={(e) => {
                          const next = [...(value.pt_slabs ?? [])];
                          next[idx] = {
                            ...slab,
                            max_gross:
                              e.target.value === ""
                                ? null
                                : Number(e.target.value),
                          };
                          onChange({ ...value, pt_slabs: next });
                        }}
                      />
                    </div>
                    <span className="mt-4">= ₹</span>
                    <div className="w-24">
                      <Label className="text-xs text-muted-foreground">
                        Standard PT
                      </Label>
                      <Input
                        type="number"
                        placeholder="Amount"
                        value={slab.amount}
                        onChange={(e) => {
                          const next = [...(value.pt_slabs ?? [])];
                          next[idx] = {
                            ...slab,
                            amount: Number(e.target.value),
                          };
                          onChange({ ...value, pt_slabs: next });
                        }}
                      />
                    </div>
                    <div className="mt-4">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-destructive px-2"
                        onClick={() => {
                          const next = (value.pt_slabs ?? []).filter(
                            (_, i) => i !== idx,
                          );
                          onChange({
                            ...value,
                            pt_slabs: next.length > 0 ? next : null,
                          });
                        }}
                      >
                        ✕
                      </Button>
                    </div>
                  </div>

                  {/* Surcharges & Demographic Exemptions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1.5 border-t border-dashed">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-muted-foreground whitespace-nowrap">
                        Month Override:
                      </span>
                      <Input
                        type="number"
                        min={1}
                        max={12}
                        className="h-7 text-xs w-16"
                        placeholder="Month"
                        value={slab.month_override?.month ?? ""}
                        onChange={(e) => {
                          const next = [...(value.pt_slabs ?? [])];
                          const m =
                            e.target.value === ""
                              ? null
                              : Number(e.target.value);
                          const amt =
                            slab.month_override?.amount ?? slab.amount;
                          next[idx] = {
                            ...slab,
                            month_override:
                              m !== null ? { month: m, amount: amt } : null,
                          };
                          onChange({ ...value, pt_slabs: next });
                        }}
                      />
                      <span>₹</span>
                      <Input
                        type="number"
                        className="h-7 text-xs w-20"
                        placeholder="Amount"
                        value={slab.month_override?.amount ?? ""}
                        onChange={(e) => {
                          const next = [...(value.pt_slabs ?? [])];
                          const amt =
                            e.target.value === ""
                              ? null
                              : Number(e.target.value);
                          const m = slab.month_override?.month ?? 2;
                          next[idx] = {
                            ...slab,
                            month_override:
                              amt !== null ? { month: m, amount: amt } : null,
                          };
                          onChange({ ...value, pt_slabs: next });
                        }}
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-muted-foreground whitespace-nowrap">
                        Gender Exemption:
                      </span>
                      <Input
                        type="text"
                        className="h-7 text-xs w-20"
                        placeholder="Gender"
                        value={slab.gender_exemption?.gender ?? ""}
                        onChange={(e) => {
                          const next = [...(value.pt_slabs ?? [])];
                          const g = e.target.value.trim();
                          const max = slab.gender_exemption?.max_gross ?? 25000;
                          next[idx] = {
                            ...slab,
                            gender_exemption: g
                              ? { gender: g, max_gross: max }
                              : null,
                          };
                          onChange({ ...value, pt_slabs: next });
                        }}
                      />
                      <span>Max Gross: ₹</span>
                      <Input
                        type="number"
                        className="h-7 text-xs w-24"
                        placeholder="Max Gross"
                        value={slab.gender_exemption?.max_gross ?? ""}
                        onChange={(e) => {
                          const next = [...(value.pt_slabs ?? [])];
                          const max =
                            e.target.value === ""
                              ? null
                              : Number(e.target.value);
                          const currentGender =
                            slab.gender_exemption?.gender ?? "female";
                          next[idx] = {
                            ...slab,
                            gender_exemption:
                              max !== null
                                ? { gender: currentGender, max_gross: max }
                                : slab.gender_exemption?.gender
                                  ? {
                                      gender: slab.gender_exemption.gender,
                                      max_gross: 0,
                                    }
                                  : null,
                          };
                          onChange({ ...value, pt_slabs: next });
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {isOrg && (
        <div className="border-t pt-4">
          <PtStateRulesSection />
        </div>
      )}

      {isOrg && (
        <div className="border-t pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
            Statutory Rates & Thresholds (Org-Wide Only)
          </h3>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-pf-rate`}>PF Rate (%)</Label>
              <Input
                id={`${idPrefix}-pf-rate`}
                type="number"
                min={0}
                max={30}
                step="0.1"
                value={value.pf_rate_percentage}
                onChange={(e) =>
                  onChange({
                    ...value,
                    pf_rate_percentage: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-pf-cap`}>PF Wage Ceiling (₹)</Label>
              <Input
                id={`${idPrefix}-pf-cap`}
                type="number"
                min={0}
                step="500"
                value={value.pf_wage_ceiling}
                onChange={(e) =>
                  onChange({
                    ...value,
                    pf_wage_ceiling: Number(e.target.value),
                  })
                }
              />
              <p
                id={`${idPrefix}-pf-cap-hint`}
                className="text-xs text-muted-foreground"
              >
                ₹15,000 or ₹25,000 follows the law for each pay month (₹25,000
                from 17 September 2026). 0 means PF on full basic. Pension (EPS)
                wages never go above the legal limit.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-esi-rate`}>ESI Rate (%)</Label>
              <Input
                id={`${idPrefix}-esi-rate`}
                type="number"
                min={0}
                max={10}
                step="0.05"
                value={value.esi_rate_percentage}
                onChange={(e) =>
                  onChange({
                    ...value,
                    esi_rate_percentage: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-esi-thresh`}>
                ESI Gross Threshold (₹)
              </Label>
              <Input
                id={`${idPrefix}-esi-thresh`}
                type="number"
                min={0}
                step="500"
                value={value.esi_wage_ceiling}
                onChange={(e) =>
                  onChange({
                    ...value,
                    esi_wage_ceiling: Number(e.target.value),
                  })
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
