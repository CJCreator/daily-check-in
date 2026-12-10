import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { toastError } from "@/lib/friendly-error";
import { toUserMessage } from "@/lib/user-message";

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
import {
  INDIAN_STATES,
  findStateRule,
  type PtSlab,
  type PtStateRules,
} from "@/lib/professional-tax";

import { getPtStateSettings, savePtStateSettings } from "./pt-state.functions";

const QUERY_KEY = ["pt-state-settings"] as const;

function fieldId(state: string, idx: number, key: string) {
  return `pt-${state.replace(/\s+/g, "-")}-${idx}-${key}`;
}

/**
 * Professional Tax slabs per state. Each employee's PT follows the state of their work location;
 * people with no location, no state, or a state not set up here get the company default PT
 * (the slabs above) and are listed in the PT return export so HR can fix them.
 */
export function PtStateRulesSection() {
  const queryClient = useQueryClient();
  const getFn = useServerFn(getPtStateSettings);
  const saveFn = useServerFn(savePtStateSettings);
  const { data, isLoading, error } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => getFn(),
  });
  // null = no unsaved changes; the saved rules are shown.
  const [draft, setDraft] = useState<PtStateRules | null>(null);
  const [adding, setAdding] = useState<string>("");

  const save = useMutation({
    mutationFn: (rules: PtStateRules) => saveFn({ data: { rules } }),
    onSuccess: async () => {
      toast.success("PT by state saved. New payroll runs will use it.");
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (err: unknown) => toastError(err),
  });

  if (isLoading) {
    return (
      <p className="text-xs text-muted-foreground">Loading PT by state…</p>
    );
  }
  if (error || !data) {
    return (
      <p role="alert" className="text-xs text-destructive-text">
        Could not load PT by state. {toUserMessage(error, "Try again.")}
      </p>
    );
  }
  if (!data.available) {
    return (
      <p className="text-xs text-muted-foreground">
        PT by state is not available yet. Until it is turned on everyone gets
        the company default PT above.
      </p>
    );
  }

  const rules = draft ?? data.rules;
  const states = Object.keys(rules).sort((a, b) => a.localeCompare(b));
  const missing = data.statesInUse.filter((s) => {
    const r = findStateRule(rules, s.state);
    return !r || (!r.no_pt && !(r.slabs && r.slabs.length > 0));
  });
  const addable = INDIAN_STATES.filter((s) => !rules[s.name]);

  const setState = (state: string, next: PtStateRules[string] | null) => {
    const copy: PtStateRules = { ...rules };
    if (next) copy[state] = next;
    else delete copy[state];
    setDraft(copy);
  };
  const setSlab = (state: string, idx: number, slab: PtSlab) => {
    const r = rules[state]!;
    const slabs = [...(r.slabs ?? [])];
    slabs[idx] = slab;
    setState(state, { ...r, slabs });
  };
  const num = (v: string) => (v === "" ? 0 : Number(v));

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium leading-none">
          Professional Tax (PT) by state
        </p>
        <p className="text-xs text-muted-foreground">
          Each person's PT follows the state of their work location. People with
          no work location, no state, or a state not set up here get the company
          default PT above, and are listed in the PT return so you can fix them.
          Changes apply to payroll runs created after you save.
        </p>
      </div>

      {(missing.length > 0 || data.peopleWithoutState > 0) && (
        <div className="rounded-md border border-warning/30 bg-warning/10 p-2 text-xs text-foreground">
          {missing.length > 0 && (
            <p>
              Not set up yet:{" "}
              {missing
                .map((m) => `${m.state} (${m.people.toLocaleString("en-IN")})`)
                .join(", ")}
              . These people get the company default PT.
            </p>
          )}
          {data.peopleWithoutState > 0 && (
            <p>
              {data.peopleWithoutState.toLocaleString("en-IN")}{" "}
              {data.peopleWithoutState === 1 ? "person has" : "people have"} no
              work location or a location with no state. Set it in Locations or
              on their profile.
            </p>
          )}
        </div>
      )}

      {states.length === 0 && (
        <p className="text-xs text-muted-foreground">No states set up yet.</p>
      )}

      {states.map((state) => {
        const r = rules[state]!;
        const slabs = r.slabs ?? [];
        return (
          <div key={state} className="space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">{state}</span>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-xs">
                  <Checkbox
                    checked={!!r.no_pt}
                    onCheckedChange={(c) =>
                      setState(state, { ...r, no_pt: c === true })
                    }
                  />
                  No PT in this state
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  aria-label={`Remove ${state} from PT by state`}
                  onClick={() => setState(state, null)}
                >
                  Remove
                </Button>
              </div>
            </div>
            {r.no_pt ? (
              <p className="text-xs text-muted-foreground">
                PT is ₹0 for everyone working in {state}.
              </p>
            ) : (
              <div className="space-y-2">
                {slabs.map((slab, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-6 sm:items-end"
                  >
                    <div className="space-y-1">
                      <Label
                        htmlFor={fieldId(state, idx, "min")}
                        className="text-xs font-normal"
                      >
                        Gross from (₹)
                      </Label>
                      <Input
                        id={fieldId(state, idx, "min")}
                        type="number"
                        min={0}
                        className="h-7 text-xs"
                        value={slab.min_gross}
                        onChange={(e) =>
                          setSlab(state, idx, {
                            ...slab,
                            min_gross: num(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={fieldId(state, idx, "max")}
                        className="text-xs font-normal"
                      >
                        Gross up to (₹, blank = no limit)
                      </Label>
                      <Input
                        id={fieldId(state, idx, "max")}
                        type="number"
                        min={0}
                        className="h-7 text-xs"
                        value={slab.max_gross ?? ""}
                        onChange={(e) =>
                          setSlab(state, idx, {
                            ...slab,
                            max_gross:
                              e.target.value === ""
                                ? null
                                : Number(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={fieldId(state, idx, "amt")}
                        className="text-xs font-normal"
                      >
                        PT a month (₹)
                      </Label>
                      <Input
                        id={fieldId(state, idx, "amt")}
                        type="number"
                        min={0}
                        className="h-7 text-xs"
                        value={slab.amount}
                        onChange={(e) =>
                          setSlab(state, idx, {
                            ...slab,
                            amount: num(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={fieldId(state, idx, "mon")}
                        className="text-xs font-normal"
                      >
                        Special month (1 to 12)
                      </Label>
                      <Input
                        id={fieldId(state, idx, "mon")}
                        type="number"
                        min={1}
                        max={12}
                        className="h-7 text-xs"
                        value={slab.month_override?.month ?? ""}
                        onChange={(e) =>
                          setSlab(state, idx, {
                            ...slab,
                            month_override:
                              e.target.value === ""
                                ? null
                                : {
                                    month: Number(e.target.value),
                                    amount:
                                      slab.month_override?.amount ??
                                      slab.amount,
                                  },
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={fieldId(state, idx, "mamt")}
                        className="text-xs font-normal"
                      >
                        PT in that month (₹)
                      </Label>
                      <Input
                        id={fieldId(state, idx, "mamt")}
                        type="number"
                        min={0}
                        className="h-7 text-xs"
                        disabled={!slab.month_override}
                        value={slab.month_override?.amount ?? ""}
                        onChange={(e) =>
                          slab.month_override &&
                          setSlab(state, idx, {
                            ...slab,
                            month_override: {
                              month: slab.month_override.month,
                              amount: num(e.target.value),
                            },
                          })
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs"
                      aria-label={`Remove slab ${idx + 1} for ${state}`}
                      onClick={() =>
                        setState(state, {
                          ...r,
                          slabs: slabs.filter((_, i) => i !== idx),
                        })
                      }
                    >
                      Remove slab
                    </Button>
                    <div className="space-y-1 sm:col-span-2">
                      <Label
                        htmlFor={fieldId(state, idx, "gen")}
                        className="text-xs font-normal"
                      >
                        Exempt gender (blank = none, e.g. female)
                      </Label>
                      <Input
                        id={fieldId(state, idx, "gen")}
                        className="h-7 text-xs"
                        value={slab.gender_exemption?.gender ?? ""}
                        onChange={(e) =>
                          setSlab(state, idx, {
                            ...slab,
                            gender_exemption: e.target.value.trim()
                              ? {
                                  gender: e.target.value,
                                  max_gross:
                                    slab.gender_exemption?.max_gross ?? 25000,
                                }
                              : null,
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label
                        htmlFor={fieldId(state, idx, "gmax")}
                        className="text-xs font-normal"
                      >
                        Exempt if gross up to (₹)
                      </Label>
                      <Input
                        id={fieldId(state, idx, "gmax")}
                        type="number"
                        min={0}
                        className="h-7 text-xs"
                        disabled={!slab.gender_exemption}
                        value={slab.gender_exemption?.max_gross ?? ""}
                        onChange={(e) =>
                          slab.gender_exemption &&
                          setSlab(state, idx, {
                            ...slab,
                            gender_exemption: {
                              gender: slab.gender_exemption.gender,
                              max_gross: num(e.target.value),
                            },
                          })
                        }
                      />
                    </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() =>
                    setState(state, {
                      ...r,
                      slabs: [
                        ...slabs,
                        {
                          min_gross:
                            slabs.length > 0
                              ? Number(slabs[slabs.length - 1]!.min_gross) + 1
                              : 0,
                          max_gross: null,
                          amount: 0,
                        },
                      ],
                    })
                  }
                >
                  Add slab
                </Button>
              </div>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="pt-add-state" className="text-xs">
            Add a state
          </Label>
          <Select value={adding} onValueChange={setAdding}>
            <SelectTrigger id="pt-add-state" className="h-8 w-60 text-xs">
              <SelectValue placeholder="Choose a state" />
            </SelectTrigger>
            <SelectContent>
              {addable.map((s) => (
                <SelectItem key={s.code} value={s.name}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!adding}
          onClick={() => {
            setState(adding, { no_pt: false, slabs: [] });
            setAdding("");
          }}
        >
          Add
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={save.isPending || draft === null}
          onClick={() => save.mutate(rules)}
        >
          Save PT by state
        </Button>
      </div>
    </div>
  );
}
