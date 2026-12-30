/**
 * Attempt limits for requests made without a sign-in. The count lives in the database (0166), so
 * it holds across serverless instances.
 */
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { dbError } from "@/lib/user-message";

/** Why this request must be turned away, or null to let it through. */
export async function attemptRefusal(
  getDb: () => Promise<SupabaseClient>,
  request: Request,
  limit: { action: string; max: number; windowSeconds: number },
): Promise<{ status: 429 | 503; message: string } | null> {
  try {
    if (await allowAttempt(await getDb(), request, limit)) return null;
  } catch (error) {
    console.error(error);
    return {
      status: 503,
      message:
        "We could not check this link just now. Please try again shortly.",
    };
  }
  return {
    status: 429,
    message:
      "Too many attempts from this connection. Wait 15 minutes and try again.",
  };
}

export async function allowAttempt(
  db: SupabaseClient,
  request: Request,
  limit: { action: string; max: number; windowSeconds: number },
): Promise<boolean> {
  // Vercel sets these itself, so a caller cannot choose their own.
  const address =
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const hash = createHash("sha256").update(address).digest("hex");
  const { data, error } = await db.rpc("rate_limit_hit", {
    _key: `${limit.action}:${hash}`,
    _max: limit.max,
    _window_seconds: limit.windowSeconds,
  });
  if (error) {
    // Without 0166 there is nothing to count with; the link token still protects the link.
    if (error.code === "PGRST202" || error.code === "42883") return true;
    throw dbError(error, "Could not check the attempt limit.");
  }
  return data === true;
}
