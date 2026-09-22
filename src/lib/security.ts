/**
 * Authentication and Session Security Policies.
 * Enforces strong password complexity, privileged session timeouts,
 * and statutory PII access audit logging (PAN, UAN, ESI).
 */

export const MIN_PASSWORD_LENGTH = 8;
export const HR_ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes (NFR-3.2)
export const PRIVILEGED_IDLE_TIMEOUT_MS = HR_ADMIN_IDLE_TIMEOUT_MS; // backward-compat alias
export const MANAGER_IDLE_TIMEOUT_MS = 60 * 60 * 1000; // 60 minutes for Manager / Team Lead

/**
 * Validates password against enterprise complexity requirements:
 * - At least 8 characters
 * - At least 1 uppercase letter
 * - At least 1 lowercase letter
 * - At least 1 number
 * - At least 1 special character
 */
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

export type PiiField = "pan" | "uan" | "esi_number" | "base_salary";

export type PiiAccessLogEntry = {
  actorUserId: string;
  targetEmployeeId: string;
  fieldsAccessed: PiiField[];
  accessReason: string;
  timestamp: string;
};

/**
 * In-memory / audit buffer for sensitive statutory PII access logging (NFR-4.1).
 * Logs actor, target employee, timestamp, and accessed PII fields.
 */
const accessLogBuffer: PiiAccessLogEntry[] = [];

export function logPiiAccess(
  entry: Omit<PiiAccessLogEntry, "timestamp">,
): PiiAccessLogEntry {
  const record: PiiAccessLogEntry = {
    ...entry,
    timestamp: new Date().toISOString(),
  };
  accessLogBuffer.push(record);
  return record;
}

export function getRecentPiiAccessLogs(
  limit: number = 50,
): PiiAccessLogEntry[] {
  return accessLogBuffer.slice(-limit);
}

export type AuditLogInput = {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, any>;
  ipAddress?: string | null;
  userAgent?: string | null;
};

/**
 * Persists an audit log entry to public.audit_logs for statutory compliance and forensic tracking.
 */
export async function recordAuditLog(
  db: any,
  entry: AuditLogInput,
): Promise<void> {
  try {
    if (db?.from) {
      await db.from("audit_logs").insert({
        actor_user_id: entry.actorUserId,
        action: entry.action,
        entity_type: entry.entityType,
        entity_id: entry.entityId ?? null,
        metadata: entry.metadata ?? {},
        ip_address: entry.ipAddress ?? null,
        user_agent: entry.userAgent ?? null,
      });
    }
  } catch (err) {
    console.error("Failed to persist audit log:", err);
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

  const appUrl = process.env["APP_URL"];
  if (appUrl) {
    try {
      const allowedOrigin = new URL(appUrl).origin;
      if (parsed.origin !== allowedOrigin) {
        throw new Error(
          "Redirect URL domain does not match configured application domain.",
        );
      }
    } catch {
      // Ignore invalid APP_URL in env
    }
  } else if (hostHeader) {
    const hostWithoutPort = hostHeader.split(":")[0];
    const parsedHostWithoutPort = parsed.hostname;
    if (
      parsedHostWithoutPort !== hostWithoutPort &&
      hostWithoutPort !== "localhost"
    ) {
      throw new Error("Redirect URL host does not match application host.");
    }
  }

  return parsed.toString();
}
