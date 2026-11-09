import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { sendZohoCliqNotification } from "../../src/lib/notify.server";

test("External Integrations: Zoho Cliq webhook failure degrades gracefully without throwing", async () => {
  // Set invalid webhook endpoint
  const originalWebhook = process.env["ZOHO_CLIQ_WEBHOOK_URL"];
  process.env["ZOHO_CLIQ_WEBHOOK_URL"] =
    "https://invalid-webhook.nonexistent-domain.test/webhook";

  // Attempting notification must not crash or throw unhandled exceptions
  let threw = false;
  try {
    await sendZohoCliqNotification(
      "Test critical notification alert",
      "Test Title",
    );
  } catch {
    threw = true;
  }

  assert.equal(
    threw,
    false,
    "Zoho Cliq failure must not block or crash the calling workflow",
  );

  if (originalWebhook) {
    process.env["ZOHO_CLIQ_WEBHOOK_URL"] = originalWebhook;
  } else {
    delete process.env["ZOHO_CLIQ_WEBHOOK_URL"];
  }
});

test("External Integrations: outbound email goes through the retry helper", () => {
  // The previous version of this test defined its own retry loop and asserted on that, which proved
  // nothing about the application (audit N11). The behaviour of the real helper is covered in
  // tests/unit/retry.test.ts; this only guards that the invite email call actually uses it.
  const source = readFileSync(
    join(
      (import.meta as ImportMeta & { dir: string }).dir,
      "..",
      "..",
      "src",
      "lib",
      "notify-email.functions.ts",
    ),
    "utf8",
  );
  const invite =
    /retryTransient\(\s*\(\)\s*=>\s*supabaseAdmin\.auth\.admin\.inviteUserByEmail/;
  assert.match(source, invite);
  assert.ok(source.includes("isTransientAuthError"));
});
