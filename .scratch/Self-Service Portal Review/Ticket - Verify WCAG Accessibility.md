## Question

How do we verify **WCAG accessibility compliance**?

**Acceptance criteria to verify**:

- Target level: AA (standard) or AAA?
- Automated testing: axe-core integrated in CI?
- Manual testing: keyboard navigation, screen reader (NVDA/JAWS), zoom 200%
- Color contrast ratios (4.5:1 normal, 3:1 large text)
- Focus indicators visible, logical tab order
- ARIA labels on interactive elements
- Form labels, error announcements
- Skip links, landmarks

**Verification approach needed**:

- `tests/a11y/accessibility.spec.ts` — existing tests?
- CI pipeline: `npm run test:a11y` or similar
- Component library (Radix UI / shadcn) — baseline accessibility
- Custom components: `WorkClock`, `RequestHistory`, `StagePanel`, `HomeBits`
- Portal routes: `/my-payslips`, `/requests`, `/profile`, `/work-hours`, `/approvals`
- Report: `reviews/accessibility-audit.md`
