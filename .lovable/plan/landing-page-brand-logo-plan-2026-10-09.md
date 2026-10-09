# Landing Page + Brand Logo Plan

A polished public landing page for CheckInDaily with a new logo, a crafted hero, and scroll-based micro animations — replacing the current instant redirect at `/`.

## 1. Brand logo (new asset)

- Generate a logo with the premium image model: a clean clock/check-in mark beside the "CheckInDaily" name, in the app's navy palette (#0F172A / #1E3A8A), transparent background, saved to `src/assets/logo.png`.
- Generate a second variant (mark only, square) for the favicon and compact header use.
- Use the logo in the landing header, the sign-in page (`/auth`), and the app sidebar header (`AppShell.tsx`).

## 2. Landing page at `/` (replaces the redirect)

New `src/routes/index.tsx` renders a real page instead of redirecting. Signed-in users still get a "Launch Workspace" button straight to `/home`; everyone else sees the page and a "Sign in" button to `/auth`.

Sections, top to bottom:

```text
+------------------------------------------------------------------+
| Header: logo + name | Features  Workflow  Payroll  Security | Sign in |
+------------------------------------------------------------------+
| HERO                                                               |
| Chip: "FY 2025-26 statutory-ready"                                |
| Headline: "Attendance, leave and payroll — one calm workspace."   |
| Subline + [Launch Workspace] [See how it works]                   |
| Right: animated product visual (attendance grid filling in,       |
| punch ring animating, payslip card sliding in)                    |
+------------------------------------------------------------------+
| Trust strip: PF - ESI - PT - TDS - LOP - Gratuity - F&F (ticker)  |
+------------------------------------------------------------------+
| Features grid (6 cards): Self-marking, Work clock, Leave chains,  |
| Payroll runs, Payslips (PDF), Alumni vault                        |
+------------------------------------------------------------------+
| "How it works" — 4-step animated timeline: Punch -> Approve ->    |
| Report -> Payroll                                                  |
+------------------------------------------------------------------+
| Payroll highlight: live mini-calculator visual (LOP, PF 12%,      |
| ESI 0.75%, PT Rs 200) with tabular numbers counting up            |
+------------------------------------------------------------------+
| Security & roles: 4 roles, RLS, audit log, PII masking            |
+------------------------------------------------------------------+
| CTA band + Footer (logo, links, live system status chip from      |
| /api/public/health)                                                |
+------------------------------------------------------------------+
```

## 3. Micro animations (CSS-first, no new dependencies)

- Hero: staggered fade/slide-in on load; the product visual loops subtle keyframe animations (grid cells filling, ring sweeping, card float).
- Scroll reveals: a tiny `useReveal` hook (IntersectionObserver) adds a class when sections enter the viewport — fade-up with 60–100ms stagger per card.
- Stat/count-up numbers in the payroll section animate when scrolled into view.
- Hover states: cards lift with the design system's elevation shadow; buttons get a subtle press/navy shift.
- All animation respects `prefers-reduced-motion` (the global CSS already forces this; the hook will too).
- No animation libraries — pure CSS transitions/keyframes + one small hook, keeping the bundle light.

## 4. Design language

- Extends the existing "Executive Precision" tokens in `src/styles.css`: navy primary, hairline borders, tabular numerals, 6–8px radii, elevated cards. No new color values outside the token system; dark-mode variants included.
- Typography: existing Inter stack; hero headline uses tight tracking and a large display size.

## 5. Files touched

- `src/assets/logo.png`, `src/assets/logo-mark.png` (new, generated)
- `src/routes/index.tsx` (rewrite: landing page, keeps auth-aware CTA)
- `src/components/landing/*` (new: Hero, FeatureGrid, HowItWorks, PayrollHighlight, SecuritySection, Footer, useReveal hook)
- `src/routes/auth.tsx`, `src/components/AppShell.tsx` (swap in the new logo)
- `src/styles.css` (a few keyframes + reveal utility classes only)
- Head metadata for `/` updated (title, description, og tags) — already present, adjusted to match the landing page.

## 6. Verification

- Build passes, `bunx tsgo` shows no new errors.
- Playwright pass at desktop and mobile widths: hero renders, animations play, CTAs route correctly, signed-out and signed-in states both work, reduced-motion respected.
