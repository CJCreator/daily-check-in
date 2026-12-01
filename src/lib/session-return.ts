/**
 * Where a person lands after signing in, and the notice shown when a page is closed to them.
 *
 * The return path is only ever a path inside this app. Anything that could leave the site
 * (another domain, "//host", a backslash trick, a script link) is dropped and the person lands on
 * Home instead. Browser storage is passed in so the logic can be tested without a browser.
 */

export const ACCESS_DENIED_NOTICE = "You don't have access to that page";

const RETURN_KEY = "checkin.return-to";
const NOTICE_KEY = "checkin.access-notice";
const PROBE_ORIGIN = "https://app.invalid";
// Pages that must never be a "return to" target: they would bounce straight back.
const NEVER_RETURN = new Set(["/auth", "/mfa", "/set-password"]);

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Returns the path (with query and hash) when it is a safe in-app path, otherwise null. */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  // Backslashes and control characters are treated as slashes by some browsers.
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PROBE_ORIGIN) return null;
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (pathname === "/" || NEVER_RETURN.has(pathname)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Remember the page the person was trying to open (used across the Two-Step Sign-In hop). */
export function rememberReturnPath(
  raw: unknown,
  storage: StorageLike | null = browserStorage(),
): void {
  const safe = safeReturnPath(raw);
  if (!safe || !storage) return;
  try {
    storage.setItem(RETURN_KEY, safe);
  } catch {
    /* storage full or blocked: the person just lands on Home */
  }
}

/** Read and clear the remembered page. Returns null when nothing safe is stored. */
export function takeReturnPath(
  storage: StorageLike | null = browserStorage(),
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RETURN_KEY);
    storage.removeItem(RETURN_KEY);
    return safeReturnPath(raw);
  } catch {
    return null;
  }
}

/** Flag that the next screen should tell the person a page was closed to them. */
export function flagAccessDenied(
  storage: StorageLike | null = browserStorage(),
): void {
  try {
    storage?.setItem(NOTICE_KEY, "1");
  } catch {
    /* no notice, the redirect still happens */
  }
}

/** True once per flag: reading it clears it. */
export function takeAccessDeniedNotice(
  storage: StorageLike | null = browserStorage(),
): boolean {
  if (!storage) return false;
  try {
    const on = storage.getItem(NOTICE_KEY) === "1";
    if (on) storage.removeItem(NOTICE_KEY);
    return on;
  } catch {
    return false;
  }
}
