import type { Location } from "@/lib/locations";

/**
 * A location picker. With `allLabel` the empty value means "every location"
 * (holiday forms and the holiday list filter); without it a location is required.
 */
export function LocationSelect({
  id,
  value,
  onChange,
  locations,
  allLabel,
  includeInactive = false,
  className,
  ariaLabel,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  locations: Location[];
  allLabel?: string;
  includeInactive?: boolean;
  className?: string;
  /** Needed when no visible <label htmlFor> points at this select. */
  ariaLabel?: string;
}) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={
        className ?? "h-9 w-full rounded-md border bg-background px-2 text-sm"
      }
    >
      {allLabel !== undefined && <option value="">{allLabel}</option>}
      {locations
        .filter((l) => includeInactive || l.active || l.id === value)
        .map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
            {l.active ? "" : " (inactive)"}
          </option>
        ))}
    </select>
  );
}
