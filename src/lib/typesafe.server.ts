import { TypeSafeClient } from "@typesafe-ai/sdk";

let cachedClient: TypeSafeClient | null = null;

/**
 * Returns a singleton TypeSafeClient instance if TYPESAFE_API_KEY is configured in the environment.
 * Returns null if the key is not set, enabling graceful fallback to deterministic heuristics.
 */
export function getTypeSafeClient(): TypeSafeClient | null {
  const apiKey = process.env["TYPESAFE_API_KEY"];
  if (!apiKey || apiKey.trim() === "") {
    return null;
  }

  if (!cachedClient) {
    cachedClient = new TypeSafeClient({
      apiKey: apiKey.trim(),
    });
  }

  return cachedClient;
}
