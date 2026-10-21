import { createIsomorphicFn } from "@tanstack/react-start";

export const getSiteUrl = createIsomorphicFn()
  .server(() => {
    const raw = process.env["APP_URL"]?.trim();
    if (!raw) return "";

    try {
      return new URL(raw).origin;
    } catch {
      return "";
    }
  })
  .client(() => window.location.origin);

export function absoluteUrl(path: string) {
  const base = getSiteUrl();
  return base ? `${base}${path}` : path;
}
