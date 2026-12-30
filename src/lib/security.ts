import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Json } from "@/integrations/supabase/types";

/**
 * Authentication and Session Security Policies.
 * Enforces strong password complexity, privileged session timeouts,
 * and statutory PII access audit logging (PAN, UAN, ESI).
 */

export const MIN_PASSWORD_LENGTH = 8;
export const HR_ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const PRIVILEGED_IDLE_TIMEOUT_MS = HR_ADMIN_IDLE_TIMEOUT_MS; // backward-compat alias
export const MANAGER_IDLE_TIMEOUT_MS = 60 * 60 * 1000;
export const EMPLOYEE_IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000;

export function validatePasswordComplexity(password: string): {
  valid: boolean;
  error?: string;
} {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: "Password must be at least 8 characters long.",
    };
  }
  if (!/[A-Z]/.test(password)) {
    return {
      valid: false,
      error: "Password must contain at least one uppercase letter (A-Z).",
    };
  }
  if (!/[a-z]/.test(password)) {
    return {
      valid: false,
      error: "Password must contain at least one lowercase letter (a-z).",
    };
  }
  if (!/[0-9]/.test(password)) {
    return {
      valid: false,
      error: "Password must contain at least one number (0-9).",
    };
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password)) {
    return {
      valid: false,
      error:
        "Password must contain at least one special character (!@#$%^&*...).",
    };
  }
  return { valid: true };
}

export type AuditLogInput = {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
};

/**
 * Persists an audit log entry to public.audit_logs for statutory compliance and forensic tracking.
 *
 * The Supabase client resolves a failed insert as `{ error }` rather than throwing, so callers
 * whose audit trail must exist (statutory PII reads, privileged writes) pass `critical: true`
 * to fail the request when the log write fails.
 */
export async function recordAuditLog(
  db: SupabaseClient<Database>,
  entry: AuditLogInput,
  options?: { critical?: boolean },
): Promise<void> {
  if (!db?.from) return;
  try {
    const { error } = await db.from("audit_logs").insert({
      actor_user_id: entry.actorUserId,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      metadata: (entry.metadata ?? {}) as Json,
      ip_address: entry.ipAddress ?? null,
      user_agent: entry.userAgent ?? null,
    });
    if (error) {
      console.error("Failed to persist audit log:", error.message);
      if (options?.critical) {
        throw new Error("Could not record audit log.");
      }
    }
  } catch (err) {
    console.error("Failed to persist audit log:", err);
    if (options?.critical) throw err;
  }
}

/**
 * Timing-safe comparison of two secrets/tokens to prevent timing oracle attacks.
 * Computes SHA-256 digests before comparison so lengths and partial prefixes do not leak.
 */
export async function safeCompareTokens(
  provided: string | null | undefined,
  expected: string | null | undefined,
): Promise<boolean> {
  if (!provided || !expected) return false;
  try {
    const enc = new TextEncoder();
    const hashA = new Uint8Array(
      await globalThis.crypto.subtle.digest("SHA-256", enc.encode(provided)),
    );
    const hashB = new Uint8Array(
      await globalThis.crypto.subtle.digest("SHA-256", enc.encode(expected)),
    );
    if (hashA.length !== hashB.length) return false;
    let diff = 0;
    for (let i = 0; i < hashA.length; i++) {
      diff |= hashA[i]! ^ hashB[i]!;
    }
    return diff === 0;
  } catch {
    return false;
  }
}

/**
 * Validates and sanitizes redirect URLs for invite/auth flows to prevent open redirect
 * and phishing attacks. Enforces http/https protocol, ensures target path is an allowed
 * auth route (like /set-password), and verifies that domain matches the application origin.
 */
export function sanitizeRedirectUrl(
  urlStr: string,
  hostHeader?: string | null,
): string {
  if (!urlStr || typeof urlStr !== "string") {
    throw new Error("Invalid redirect URL.");
  }
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error("Invalid redirect URL format.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Redirect URL must use http or https.");
  }

  if (parsed.pathname !== "/set-password" && parsed.pathname !== "/auth") {
    throw new Error(
      "Redirect destination must be a designated authentication path.",
    );
  }

  // Keep the origin check throw outside try/catch so it can never be swallowed;
  // only parsing APP_URL is wrapped.
  const appUrl = process.env["APP_URL"];
  const isProduction = process.env["NODE_ENV"] === "production";
  let allowedOrigin: string | null = null;
  if (appUrl) {
    try {
      allowedOrigin = new URL(appUrl).origin;
    } catch {
      allowedOrigin = null;
    }
  }

  if (allowedOrigin) {
    if (parsed.origin !== allowedOrigin) {
      throw new Error(
        "Redirect URL domain does not match configured application domain.",
      );
    }
    return parsed.toString();
  }

  // In production APP_URL is mandatory so callers cannot spoof origins via the Host header.
  if (isProduction) {
    throw new Error(
      "APP_URL must be configured to validate redirect destinations.",
    );
  }

  if (!hostHeader) {
    throw new Error("Cannot validate redirect URL without APP_URL or host.");
  }
  const hostWithoutPort = hostHeader.split(":")[0];
  if (parsed.hostname !== hostWithoutPort) {
    throw new Error("Redirect URL host does not match application host.");
  }

  return parsed.toString();
}
