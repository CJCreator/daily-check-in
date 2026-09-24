import { score } from "@typesafe-ai/sdk";
import { getTypeSafeClient } from "./typesafe.server";

export type CoverageMetrics = {
  requestId: string;
  teamSize: number;
  approvedOutCount: number;
  pendingCount: number;
  isMonthEnd?: boolean;
};

export type CoverageSeverityResult = {
  requestId: string;
  severity: "acceptable" | "tight" | "critical";
  score: number;
  isConflict: boolean;
};

/**
 * Deterministic fallback logic based on operational staffing ratios.
 */
export function fallbackAssessCoverageSeverity(
  metrics: CoverageMetrics,
): Omit<CoverageSeverityResult, "requestId"> {
  const teamSize = Math.max(1, metrics.teamSize);
  const totalOut = metrics.approvedOutCount + metrics.pendingCount;

  if (totalOut <= 1) {
    return {
      severity: "acceptable",
      score: 0.1,
      isConflict: false,
    };
  }

  const outRatio = totalOut / teamSize;

  // If more than half the team is out, or small team (<=3) with 2+ out
  if (outRatio >= 0.5 || (teamSize <= 3 && totalOut >= 2)) {
    return {
      severity: "critical",
      score: 2.0,
      isConflict: true,
    };
  }

  // If >25% of team is out or it's month-end crunch
  if (outRatio >= 0.25 || (metrics.isMonthEnd && totalOut >= 2)) {
    return {
      severity: "tight",
      score: 1.0,
      isConflict: true,
    };
  }

  return {
    severity: "acceptable",
    score: 0.4,
    isConflict: totalOut > 1,
  };
}

/**
 * Evaluates coverage conflict severity using TypeSafe System One.
 */
export async function assessCoverageSeverities(
  batch: CoverageMetrics[],
): Promise<Record<string, CoverageSeverityResult>> {
  const results: Record<string, CoverageSeverityResult> = {};
  if (!batch || batch.length === 0) return results;

  const client = getTypeSafeClient();

  for (const item of batch) {
    const totalOut = item.approvedOutCount + item.pendingCount;
    if (totalOut <= 1) {
      results[item.requestId] = {
        requestId: item.requestId,
        severity: "acceptable",
        score: 0,
        isConflict: false,
      };
      continue;
    }

    if (!client) {
      const fallback = fallbackAssessCoverageSeverity(item);
      results[item.requestId] = {
        requestId: item.requestId,
        ...fallback,
      };
      continue;
    }

    try {
      const response = await client.systemOne({
        state: {
          team_size: item.teamSize,
          already_approved_out: item.approvedOutCount,
          pending_including_this: item.pendingCount,
          date_type: item.isMonthEnd ? "month_end" : "regular",
        },
        questions: {
          coverage: score(
            "How risky is approving this leave for operational coverage and business continuity?",
            ["acceptable", "tight", "critical"],
          ),
        },
      });

      const coverageScore = response.answers.coverage.score;
      let severity: "acceptable" | "tight" | "critical" = "acceptable";
      if (coverageScore >= 1.5) {
        severity = "critical";
      } else if (coverageScore >= 0.6) {
        severity = "tight";
      }

      results[item.requestId] = {
        requestId: item.requestId,
        severity,
        score: coverageScore,
        isConflict: true,
      };
    } catch {
      const fallback = fallbackAssessCoverageSeverity(item);
      results[item.requestId] = {
        requestId: item.requestId,
        ...fallback,
      };
    }
  }

  return results;
}
