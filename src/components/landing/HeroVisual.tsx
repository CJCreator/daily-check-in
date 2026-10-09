/**
 * Animated product visual for the landing hero: a filling attendance grid,
 * a live work-clock ring and a floating check-in card. Pure CSS/SVG, tokens.
 */
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];

export function HeroVisual() {
  return (
    <div className="relative mx-auto w-full max-w-lg" aria-hidden="true">
      {/* soft glow */}
      <div className="absolute -inset-8 rounded-full bg-primary/10 blur-3xl" />

      {/* main card: attendance grid */}
      <div
        className="lp-hero-in relative rounded-xl border bg-card p-5 shadow-xl shadow-primary/10"
        style={{ animationDelay: "250ms" }}
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Team attendance
            </p>
            <p className="text-sm font-semibold text-foreground">
              October 2026
            </p>
          </div>
          <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
            Live
          </span>
        </div>

        <div className="mt-4 grid grid-cols-7 gap-1.5">
          {DAYS.map((d, i) => (
            <span
              key={i}
              className="text-center text-[10px] font-medium text-muted-foreground"
            >
              {d}
            </span>
          ))}
          {Array.from({ length: 28 }).map((_, i) => {
            const weekend = i % 7 >= 5;
            return (
              <span
                key={i}
                className={
                  weekend
                    ? "aspect-square rounded-[3px] bg-muted"
                    : "aspect-square rounded-[3px] bg-primary"
                }
                style={
                  weekend
                    ? undefined
                    : {
                        animation: `lp-cell-pulse 3.6s ease-in-out ${(i * 0.11).toFixed(2)}s infinite`,
                      }
                }
              />
            );
          })}
        </div>

        <div className="mt-4 flex items-center gap-4 border-t pt-4">
          <svg viewBox="0 0 100 100" className="size-16 -rotate-90">
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              strokeWidth="8"
              className="stroke-muted"
            />
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray="264"
              className="stroke-primary"
              style={{
                animation:
                  "lp-ring-sweep 1.8s cubic-bezier(0.22,1,0.36,1) 0.6s both",
              }}
            />
          </svg>
          <div>
            <p className="text-[11px] text-muted-foreground">Today's work</p>
            <p className="text-lg font-semibold tabular-nums text-foreground">
              7h 52m
            </p>
            <p className="text-[11px] text-muted-foreground">
              Checked in 09:28 · Lunch deducted
            </p>
          </div>
        </div>
      </div>

      {/* floating check-in card */}
      <div
        className="lp-hero-in absolute -bottom-14 -left-2 w-52 sm:-left-12"
        style={{ animationDelay: "600ms" }}
      >
        <div className="lp-float rounded-lg border bg-card p-3.5 shadow-lg shadow-primary/10">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Today
            </p>
            <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-medium text-primary">
              On time
            </span>
          </div>
          <div className="mt-2 space-y-1 text-[11px] tabular-nums">
            <Row label="Checked in" value="09:28" />
            <Row label="Mode" value="Work from home" />
            <Row label="Break" value="−45m" />
          </div>
          <div className="mt-2 flex justify-between border-t pt-2 text-xs font-semibold tabular-nums text-foreground">
            <span>Net hours</span>
            <span className="text-primary">7h 52m</span>
          </div>
        </div>
      </div>

      {/* floating presence chip */}
      <div
        className="lp-hero-in absolute -top-5 -right-2 sm:-right-8"
        style={{ animationDelay: "850ms" }}
      >
        <div
          className="lp-float flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-[11px] font-medium text-foreground shadow-md"
          style={{ animationDelay: "1.2s" }}
        >
          <span className="size-1.5 rounded-full bg-primary" />
          Team present · 42 of 45
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-muted-foreground">
      <span>{label}</span>
      <span className="text-foreground">{value}</span>
    </div>
  );
}
