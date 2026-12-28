/**
 * supabase-js repeats SIGNED_IN for the same person each time a hidden tab becomes visible again.
 * Reloading on each one refetched every query on the page, so only a real change of person counts.
 */
export function createAuthChangeFilter() {
  // undefined: not told yet who is signed in.
  let currentUserId: string | null | undefined;
  return (event: string, userId: string | null): boolean => {
    const previous = currentUserId;
    currentUserId = userId;
    if (event === "SIGNED_OUT" || event === "USER_UPDATED") return true;
    // Any event may be the first to show a new person, for example TOKEN_REFRESHED after another
    // tab signed in as someone else.
    return userId !== null && previous !== undefined && previous !== userId;
  };
}
