import { noul, score } from "@typesafe-ai/sdk";
import { getTypeSafeClient } from "./typesafe.server";

export type LeaveRiskAssessment = {
  requestId: string;
  isRoutine: boolean;
  riskScore: number;
  riskCategory: "routine" | "moderate" | "escalate";
  negativeSentiment: boolean;
  sentimentProbability: number;
};

export type LeaveRequestInput = {
  id: string;
  note?: string | null;
  code?: string | null;
};

const ESCALATION_KEYWORDS = [
  "incident",
  "harass",
  "complaint",
  "conflict",
  "dispute",
  "resign",
  "notice period",
  "legal",
  "lawyer",
  "police",
  "emergency",
  "hospitalized",
  "grievance",
  "unacceptable",
  "toxic",
  "hostile",
];

const ROUTINE_KEYWORDS = [
  "doctor",
  "dentist",
  "appointment",
  "fever",
  "cold",
  "cough",
  "headache",
  "stomach",
  "wfh",
  "work from home",
  "personal work",
  "personal errand",
  "family function",
  "wedding",
  "travel",
  "vacation",
  "bank work",
  "home maintenance",
  "routine",
];

/**
 * Deterministic fallback logic when TypeSafe API key is unavailable or the service is unreachable.
 */
export function fallbackAssessLeaveRisk(
  note?: string | null,
  code?: string | null,
): Omit<LeaveRiskAssessment, "requestId"> {
  const text = (note ?? "").trim().toLowerCase();
  if (!text) {
    return {
      isRoutine: true,
      riskScore: 0,
      riskCategory: "routine",
      negativeSentiment: false,
      sentimentProbability: 0,
    };
  }

  const hasEscalationWord = ESCALATION_KEYWORDS.some((kw) => text.includes(kw));
  if (hasEscalationWord) {
    return {
      isRoutine: false,
      riskScore: 2,
      riskCategory: "escalate",
      negativeSentiment: true,
      sentimentProbability: 0.85,
    };
  }

  const hasRoutineWord = ROUTINE_KEYWORDS.some((kw) => text.includes(kw));
  if (hasRoutineWord && text.length <= 150) {
    return {
      isRoutine: true,
      riskScore: 0.2,
      riskCategory: "routine",
      negativeSentiment: false,
      sentimentProbability: 0.05,
    };
  }

  // If text is lengthy and narrative without routine markers, mark moderate for manager review
  if (text.length > 100) {
    return {
      isRoutine: false,
      riskScore: 1.2,
      riskCategory: "moderate",
      negativeSentiment: false,
      sentimentProbability: 0.35,
    };
  }

  return {
    isRoutine: true,
    riskScore: 0.5,
    riskCategory: "routine",
    negativeSentiment: false,
    sentimentProbability: 0.1,
  };
}

/**
 * Evaluates leave requests and returns structured risk & sentiment assessments.
 * Uses TypeSafe System One (Jev) when configured, falling back to deterministic heuristics.
 */
export async function assessLeaveRisk(
  requests: LeaveRequestInput[],
): Promise<Record<string, LeaveRiskAssessment>> {
  const results: Record<string, LeaveRiskAssessment> = {};
  if (!requests || requests.length === 0) return results;

  const client = getTypeSafeClient();

  for (const req of requests) {
    const note = req.note?.trim();

    if (!note) {
      results[req.id] = {
        requestId: req.id,
        isRoutine: true,
        riskScore: 0,
        riskCategory: "routine",
        negativeSentiment: false,
        sentimentProbability: 0,
      };
      continue;
    }

    if (!client) {
      const fallback = fallbackAssessLeaveRisk(note, req.code);
      results[req.id] = {
        requestId: req.id,
        ...fallback,
      };
      continue;
    }

    try {
      const response = await client.systemOne({
        state: {
          note: note,
          code: req.code ?? "LEAVE",
        },
        questions: {
          risk: score(
            "How much does this leave note signal operational risk, escalation, or a personal situation that a manager should personally review?",
            ["routine", "moderate", "escalate"],
          ),
          sentiment: noul(
            "Does `note` express frustration, dissatisfaction, grievance, or interpersonal conflict?",
          ),
        },
      });

      const riskScore = response.answers.risk.score;
      const sentimentProb = response.answers.sentiment.noul;

      let riskCategory: "routine" | "moderate" | "escalate" = "routine";
      if (riskScore >= 1.5 || sentimentProb >= 0.7) {
        riskCategory = "escalate";
      } else if (riskScore >= 0.7 || sentimentProb >= 0.4) {
        riskCategory = "moderate";
      }

      const isRoutine = riskCategory === "routine" && sentimentProb < 0.4;

      results[req.id] = {
        requestId: req.id,
        isRoutine,
        riskScore,
        riskCategory,
        negativeSentiment: sentimentProb >= 0.5,
        sentimentProbability: sentimentProb,
      };
    } catch {
      const fallback = fallbackAssessLeaveRisk(note, req.code);
      results[req.id] = {
        requestId: req.id,
        ...fallback,
      };
    }
  }

  return results;
}
