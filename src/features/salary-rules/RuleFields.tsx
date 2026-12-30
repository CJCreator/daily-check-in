import { X } from "lucide-react";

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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
          <Label htmlFor={`${idPrefix}-cl`}>
            Casual leave allowance (per month)
          </Label>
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
          <Label htmlFor={`${idPrefix}-la`}>
            Late arrivals per Loss of Pay (LOP) day
          </Label>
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
          <Label htmlFor={`${idPrefix}-basic`}>Basic pay (% of gross)</Label>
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
          <Label htmlFor={`${idPrefix}-pt`}>
            Professional Tax (PT) amount (₹)
          </Label>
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
            PT gross threshold (₹)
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
            Maximum casual leave carried forward (days)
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
          <Label htmlFor={`${idPrefix}-weekoff`}>Week-off schedule</Label>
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
                5-day week (Saturday and Sunday off)
              </SelectItem>
              <SelectItem value="six_day">
                6-day week (Sunday only off)
              </SelectItem>
              <SelectItem value="alternate_saturday">
                Alternate Saturdays (2nd and 4th Saturday, plus all Sundays)
              </SelectItem>
              <SelectItem value="custom">Custom days</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-divisor`}>
            Days used to work out daily pay
          </Label>
          <Select
            value={value.pay_divisor_strategy || "fixed_standard_days"}
            onValueChange={(val) =>
              onChange({
                ...value,
                pay_divisor_strategy: val as PayDivisorStrategy,
              })
            }
          >
            <SelectTrigger
              id={`${idPrefix}-divisor`}
              className="h-9"
              aria-describedby={`${idPrefix}-divisor-hint`}
            >
              <SelectValue placeholder="Choose how daily pay is worked out" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fixed_standard_days">
                Same number of days every month (for example 30)
              </SelectItem>
              <SelectItem value="actual_calendar_days">
                Days in that month (28 to 31)
              </SelectItem>
              <SelectItem value="actual_working_days">
                Working days only (no week-offs or holidays)
              </SelectItem>
            </SelectContent>
          </Select>
          <p
            id={`${idPrefix}-divisor-hint`}
            className="text-xs text-muted-foreground"
          >
            Monthly pay is divided by this many days to get one day of pay. It
            is used for Loss of Pay (LOP) deductions.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-cutoff`}>Payroll cut-off day</Label>
          <Input
            id={`${idPrefix}-cutoff`}
            type="number"
            min={0}
            max={31}
            step="1"
            placeholder="0 for month end"
            aria-describedby={`${idPrefix}-cutoff-hint`}
            value={value.payroll_cutoff_day ?? 0}
            onChange={(e) =>
              onChange({
                ...value,
                payroll_cutoff_day: Number(e.target.value),
              })
            }
          />
          <p
            id={`${idPrefix}-cutoff-hint`}
            className="text-xs text-muted-foreground"
          >
            Attendance after this day of the month goes into the next payroll.
            Use 0 to count the whole month.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-hra`}>HRA (% of basic pay)</Label>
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
          <div
            className="space-y-1.5 sm:col-span-3"
            role="group"
            aria-labelledby={`${idPrefix}-custom-off-label`}
          >
            {/* D12: custom week-off days are configurable in the UI and
                persisted to custom_week_off_days. */}
            <p
              id={`${idPrefix}-custom-off-label`}
              className="text-sm font-medium leading-none"
            >
              Custom week-off days
            </p>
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
            <p className="text-sm font-medium leading-none">
              {isOrg
                ? "Company default PT slabs (used when a person's work state is not set up)"
                : "Default PT slabs for this team (used when a person's work state is not set up)"}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs"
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
              Add slab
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
                  <div className="flex flex-wrap items-end gap-2 text-sm">
                    <div className="min-w-32 flex-1">
                      <Label
                        htmlFor={`${idPrefix}-slab-${idx}-min`}
                        className="text-xs text-muted-foreground"
                      >
                        Minimum gross (₹)
                      </Label>
                      <Input
                        id={`${idPrefix}-slab-${idx}-min`}
                        type="number"
                        placeholder="Minimum gross"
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
                    <span className="pb-2">to</span>
                    <div className="min-w-32 flex-1">
                      <Label
                        htmlFor={`${idPrefix}-slab-${idx}-max`}
                        className="text-xs text-muted-foreground"
                      >
                        Maximum gross (leave empty for no limit)
                      </Label>
                      <Input
                        id={`${idPrefix}-slab-${idx}-max`}
                        type="number"
                        placeholder="Maximum gross"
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
                    <span className="pb-2">= ₹</span>
                    <div className="w-24">
                      <Label
                        htmlFor={`${idPrefix}-slab-${idx}-amount`}
                        className="text-xs text-muted-foreground"
                      >
                        PT amount
                      </Label>
                      <Input
                        id={`${idPrefix}-slab-${idx}-amount`}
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
                    <div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive-text"
                        aria-label={`Remove slab ${idx + 1}`}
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
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  {/* Surcharges & Demographic Exemptions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1.5 border-t border-dashed">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-muted-foreground whitespace-nowrap">
                        Month override:
                      </span>
                      <Input
                        type="number"
                        min={1}
                        max={12}
                        className="h-7 text-xs w-16"
                        placeholder="Month"
                        aria-label={`Slab ${idx + 1} override month (1 to 12)`}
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
                        aria-label={`Slab ${idx + 1} override amount (₹)`}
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

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-muted-foreground whitespace-nowrap">
                        Gender exemption:
                      </span>
                      <Input
                        type="text"
                        className="h-7 text-xs w-20"
                        placeholder="Gender"
                        aria-label={`Slab ${idx + 1} exempt gender`}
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
                      <span>Maximum gross: ₹</span>
                      <Input
                        type="number"
                        className="h-7 text-xs w-24"
                        placeholder="Maximum gross"
                        aria-label={`Slab ${idx + 1} exemption maximum gross (₹)`}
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
          <h3 className="text-xs font-semibold text-muted-foreground mb-3">
            PF and ESI rates (company-wide only)
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-pf-rate`}>PF rate (%)</Label>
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
              <Label htmlFor={`${idPrefix}-pf-cap`}>PF wage ceiling (₹)</Label>
              <Input
                id={`${idPrefix}-pf-cap`}
                aria-describedby={`${idPrefix}-pf-cap-hint`}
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
              <Label htmlFor={`${idPrefix}-esi-rate`}>ESI rate (%)</Label>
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
                ESI gross threshold (₹)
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
