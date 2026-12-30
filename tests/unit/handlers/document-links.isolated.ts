/** Item 48: who may revoke a document link. */
import { beforeEach, expect, test } from "bun:test";

import { caller, reset, seedPeople, state, UID } from "./harness";

const { revokeDocumentLink } =
  (await import("../../../src/lib/secure-document-link.functions")) as any;

beforeEach(() => {
  reset();
  seedPeople();
});

test("revoking needs a two-step sign-in", async () => {
  await expect(
    revokeDocumentLink({
      data: { linkId: "cccccccc-0000-4000-8000-000000000001" },
      context: caller(UID.hr, "aal1"),
    }),
  ).rejects.toThrow("Two-Step");
  expect(state.tables["audit_logs"] ?? []).toEqual([]);
});
