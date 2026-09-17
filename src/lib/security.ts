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
export function validatePasswordComplexity(password: string): { valid: boolean; error?: string } {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, error: "Password must be at least 8 characters long." };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, error: "Password must contain at least one uppercase letter (A-Z)." };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, error: "Password must contain at least one lowercase letter (a-z)." };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, error: "Password must contain at least one number (0-9)." };
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password)) {
    return {
      valid: false,
      error: "Password must contain at least one special character (!@#$%^&*...).",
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

export function logPiiAccess(entry: Omit<PiiAccessLogEntry, "timestamp">): PiiAccessLogEntry {
  const record: PiiAccessLogEntry = {
    ...entry,
    timestamp: new Date().toISOString(),
  };
  accessLogBuffer.push(record);
  return record;
}

export function getRecentPiiAccessLogs(limit: number = 50): PiiAccessLogEntry[] {
  return accessLogBuffer.slice(-limit);
}
