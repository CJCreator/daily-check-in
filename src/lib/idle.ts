/**
 * When this person last did something, kept on the device so the idle limit still applies after
 * the browser is closed. Every tab of the app reads and writes the same stamp.
 */
const PREFIX = "app:last-activity:";

export function readActivity(userId: string): number | null {
  try {
    const at = Number(window.localStorage.getItem(PREFIX + userId));
    if (!Number.isFinite(at) || at <= 0) return null;
    const now = Date.now();
    if (at <= now) return at;
    // Written by a clock that ran ahead: left as it is, the limit would never be reached.
    writeActivity(userId, now);
    return now;
  } catch {
    return null;
  }
}

export function writeActivity(userId: string, at: number): void {
  try {
    window.localStorage.setItem(PREFIX + userId, String(at));
  } catch {
    // Storage unavailable (private mode, quota): the limit then lasts only while the page is open.
  }
}

/** Forgets every stamp on this device, so a new sign-in is not judged by an old one. */
export function clearActivity(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    // Nothing to forget when storage is unavailable.
  }
}
