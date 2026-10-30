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
import type { RuleParams, WeekOffPattern } from "@/lib/payroll";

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
                pay_divisor_strategy: val as any,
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
            <Label>Professional Tax (PT) Slabs</Label>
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
                <div key={idx} className="flex items-center gap-2 text-sm">
                  <div className="flex-1">
                    <Input
                      type="number"
                      placeholder="Min Gross"
                      value={slab.min_gross}
                      onChange={(e) => {
                        const next = [...(value.pt_slabs ?? [])];
                        next[idx] = {
                          min_gross: Number(e.target.value),
                          max_gross: slab.max_gross,
                          amount: slab.amount,
                        };
                        onChange({ ...value, pt_slabs: next });
                      }}
                    />
                  </div>
                  <span>to</span>
                  <div className="flex-1">
                    <Input
                      type="number"
                      placeholder="Max Gross (empty for ∞)"
                      value={slab.max_gross ?? ""}
                      onChange={(e) => {
                        const next = [...(value.pt_slabs ?? [])];
                        next[idx] = {
                          min_gross: slab.min_gross,
                          max_gross:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                          amount: slab.amount,
                        };
                        onChange({ ...value, pt_slabs: next });
                      }}
                    />
                  </div>
                  <span>= ₹</span>
                  <div className="w-24">
                    <Input
                      type="number"
                      placeholder="Amount"
                      value={slab.amount}
                      onChange={(e) => {
                        const next = [...(value.pt_slabs ?? [])];
                        next[idx] = {
                          min_gross: slab.min_gross,
                          max_gross: slab.max_gross,
                          amount: Number(e.target.value),
                        };
                        onChange({ ...value, pt_slabs: next });
                      }}
                    />
                  </div>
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
              ))}
            </div>
          )}
        </div>
      </div>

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
