/**
 * Authentication and Session Security Policies.
 * Enforces strong password complexity and privileged session timeouts.
 */

export const MIN_PASSWORD_LENGTH = 8;
export const PRIVILEGED_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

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
