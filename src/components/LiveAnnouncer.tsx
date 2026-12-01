import { useEffect, useState } from "react";

/**
 * Screen-reader announcements for outcomes that a sighted user sees as a short-lived toast: a
 * check-in that worked or failed, a leave request that went in. Mount <LiveAnnouncer /> once (in the
 * root layout) and call announce() from anywhere.
 *
 * Two always-present regions are used, one polite (success) and one assertive (failure), because
 * a live region only speaks changes made after it is already in the page.
 */
type Politeness = "polite" | "assertive";
type Listener = (message: string, politeness: Politeness) => void;

const listeners = new Set<Listener>();

/** Speak a message to screen readers. Failures should pass "assertive"; the default is "polite". */
export function announce(message: string, politeness: Politeness = "polite") {
  for (const listener of listeners) listener(message, politeness);
}

export function LiveAnnouncer() {
  const [polite, setPolite] = useState("");
  const [assertive, setAssertive] = useState("");

  useEffect(() => {
    const listener: Listener = (message, politeness) => {
      const set = politeness === "assertive" ? setAssertive : setPolite;
      // Clear first so the same sentence said twice in a row is still announced.
      set("");
      setTimeout(() => set(message), 50);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="live-announcer-polite"
      >
        {polite}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
        data-testid="live-announcer-assertive"
      >
        {assertive}
      </div>
    </>
  );
}
