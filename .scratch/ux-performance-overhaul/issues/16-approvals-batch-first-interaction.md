# 16 — Approvals batch-first interaction

**What to build:** A batch-first approval inbox with keyboard control, one-action approval plus deferred
undo, reasoned rejection, auto-advance, and the guarded approve-all.

**Blocked by:** 15 — Needs attention queue; 10 — Shared data-access foundation.

**Status:** resolved

**Slice:** Approver

- [x] `J/K` moves focus, `A` approves, and `R` opens rejection; focus remains visible.
- [x] Approving is one action with a five-second Undo that commits immediately on navigation.
- [x] Rejection requires a preset reason and accepts an optional note; mass rejection is impossible.
- [x] The queue auto-advances to the next item after a decision.
- [x] Approve All remains guarded and surfaces conflict and note counts before confirming.
- [x] Failed deferred commits revert the row and offer retry.
- [x] Tests cover undo, commit-on-navigate, failure rollback, keyboard flow, and batch undo.

## Resolution
1. Added full keyboard controls (`J/K` focus with visible ring indicators and feed semantics, `A` approve, `R` rejection modal) with guards against typing in inputs/modals.
2. Implemented 1-action approval with 5-second deferred Undo toast; immediate commit triggers on navigation (`beforeunload` / router unmount) and subsequent decisions.
3. Implemented reasoned rejection dialog with preset reasons (`REJECTION_PRESET_REASONS`) and optional notes; eliminated bulk rejection to prohibit mass un-reasoned rejections.
4. Auto-advance moves focus to the adjacent item upon single-action approval or rejection.
5. Guarded Approve All dialog computes and surfaces total requests, coverage conflicts, and attached note counts before confirmation.
6. Error handling reverts optimistic hides and surfaces a "Retry" button toast on deferred failure.
7. Unit tests in `tests/unit/approvals-batch-interaction.test.ts` verify keyboard flow, focus indicators, reasoned rejections, guarded summaries, and mass-rejection prohibition.
