import * as React from "react";

import { cn } from "@/lib/utils";

export interface ToggleGroupOption<V extends string> {
  value: V;
  label: React.ReactNode;
  disabled?: boolean;
  /** Needed when the label is only an icon. */
  ariaLabel?: string;
}

interface ToggleGroupProps<V extends string> {
  /** Accessible name of the whole group, for example "Report period". */
  label: string;
  value: V;
  onValueChange: (value: V) => void;
  options: ToggleGroupOption<V>[];
  className?: string;
}

type Step = 1 | -1 | "first" | "last";

const KEY_STEPS: Record<string, Step> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  Home: "first",
  End: "last",
};

/** Single-choice button group with radio behaviour: arrow keys move, Tab enters and leaves once. */
export function ToggleGroup<V extends string>({
  label,
  value,
  onValueChange,
  options,
  className,
}: ToggleGroupProps<V>) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options
    .map((o, i) => (o.disabled ? -1 : i))
    .filter((i) => i >= 0);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const tabStop =
    selectedIndex >= 0 && !options[selectedIndex]?.disabled
      ? selectedIndex
      : (enabled[0] ?? -1);

  function move(from: number, step: Step) {
    if (enabled.length === 0) return;
    let target: number | undefined;
    if (step === "first") target = enabled[0];
    else if (step === "last") target = enabled[enabled.length - 1];
    else {
      const pos = enabled.indexOf(from);
      target = enabled[(pos + step + enabled.length) % enabled.length];
    }
    if (target === undefined) return;
    const option = options[target];
    if (!option) return;
    refs.current[target]?.focus();
    onValueChange(option.value);
  }

  function onKeyDown(e: React.KeyboardEvent, index: number) {
    const step = KEY_STEPS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    move(index, step);
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-input bg-muted p-1",
        className,
      )}
    >
      {options.map((option, i) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.ariaLabel}
            disabled={option.disabled}
            tabIndex={i === tabStop ? 0 : -1}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "inline-flex min-h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded px-3 text-sm font-medium transition-colors max-md:min-h-[44px] max-md:min-w-[44px]",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
              "disabled:pointer-events-none disabled:opacity-50",
              checked
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
