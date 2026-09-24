import { choice } from "@typesafe-ai/sdk";
import { getTypeSafeClient } from "./typesafe.server";

export type BlockerAction =
  | "override_and_proceed"
  | "contact_employee"
  | "contact_manager"
  | "must_resolve_first";

export type BlockerItem = {
  id: string;
  kind: "pending_leave" | "missing_salary";
  date: string;
  employee_id: string;
  employee_name: string;
  days_pending?: number;
  has_salary?: boolean;
};

export type BlockerTriageResult = {
  blockerId: string;
  action: BlockerAction;
  confidence: number;
  label: string;
};

const ACTION_LABELS: Record<BlockerAction, string> = {
  override_and_proceed: "Suggested: Override",
  contact_employee: "Suggested: Contact Employee",
  contact_manager: "Suggested: Remind Manager",
  must_resolve_first: "Suggested: Must Resolve",
};

/**
 * Deterministic fallback logic for payroll blocker triage.
 */
export function fallbackTriageBlocker(
  blocker: BlockerItem,
): Omit<BlockerTriageResult, "blockerId"> {
  if (blocker.kind === "missing_salary") {
    return {
      action: "must_resolve_first",
      confidence: 1.0,
      label: ACTION_LABELS.must_resolve_first,
    };
  }

  // Pending leave: if pending for more than 7 days, HR should override to close payroll;
  // otherwise remind manager to act.
  const daysPending = blocker.days_pending ?? 0;
  if (daysPending >= 7) {
    return {
      action: "override_and_proceed",
      confidence: 0.85,
      label: ACTION_LABELS.override_and_proceed,
    };
  }

  return {
    action: "contact_manager",
    confidence: 0.9,
    label: ACTION_LABELS.contact_manager,
  };
}

/**
 * Triages payroll blockers using TypeSafe System One.
 */
export async function triageBlockers(
  blockers: BlockerItem[],
): Promise<Record<string, BlockerTriageResult>> {
  const results: Record<string, BlockerTriageResult> = {};
  if (!blockers || blockers.length === 0) return results;

  const client = getTypeSafeClient();

  for (const b of blockers) {
    if (!client) {
      const fallback = fallbackTriageBlocker(b);
      results[b.id] = {
        blockerId: b.id,
        ...fallback,
      };
      continue;
    }

    try {
      const response = await client.systemOne({
        state: {
          kind: b.kind,
          days_pending: b.days_pending ?? 0,
          employee_name: b.employee_name,
          employee_has_salary: b.has_salary ?? b.kind !== "missing_salary",
        },
        questions: {
          action: choice(
            "What is the recommended HR action for this payroll blocker?",
            {
              override_and_proceed:
                "Blocker can be safely overridden with standard policy without blocking run.",
              contact_employee:
                "Employee should be directly contacted to resolve missing details or submit regularization.",
              contact_manager:
                "Manager should be reminded to approve pending team leave.",
              must_resolve_first:
                "Critical blocker that cannot be overridden and must be resolved before payroll calculation.",
            },
          ),
        },
      });

      const selected = response.answers.action.choice as BlockerAction;
      const confidence = response.answers.action.confidence ?? 0.8;

      results[b.id] = {
        blockerId: b.id,
        action: selected,
        confidence,
        label: ACTION_LABELS[selected] ?? ACTION_LABELS.must_resolve_first,
      };
    } catch {
      const fallback = fallbackTriageBlocker(b);
      results[b.id] = {
        blockerId: b.id,
        ...fallback,
      };
    }
  }

  return results;
}
