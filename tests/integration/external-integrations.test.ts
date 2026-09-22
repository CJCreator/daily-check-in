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

test("External Integrations: Email send retry and failure logging simulation", async () => {
  interface EmailTask {
    recipient: string;
    attempts: number;
    maxRetries: number;
    status: "pending" | "sent" | "failed";
    lastError?: string;
  }

  const emailQueue: EmailTask[] = [];

  async function dispatchEmail(
    task: EmailTask,
    mockSender: () => Promise<boolean>,
  ): Promise<void> {
    while (task.attempts < task.maxRetries && task.status !== "sent") {
      task.attempts++;
      try {
        const success = await mockSender();
        if (success) {
          task.status = "sent";
          return;
        }
      } catch (err: any) {
        task.lastError = err.message;
      }
    }
    task.status = "failed";
  }

  // 1. Transient failure succeeds on retry
  let attemptCount = 0;
  const transientTask: EmailTask = {
    recipient: "emp@test.com",
    attempts: 0,
    maxRetries: 3,
    status: "pending",
  };

  await dispatchEmail(transientTask, async () => {
    attemptCount++;
    if (attemptCount < 2) throw new Error("Connection reset by peer");
    return true;
  });

  assert.equal(transientTask.status, "sent");
  assert.equal(transientTask.attempts, 2);

  // 2. Persistent failure exhausts retries and is recorded as 'failed' rather than dropped silently
  const persistentTask: EmailTask = {
    recipient: "unreachable@test.com",
    attempts: 0,
    maxRetries: 3,
    status: "pending",
  };

  await dispatchEmail(persistentTask, async () => {
    throw new Error("SMTP 550 Mailbox unavailable");
  });

  assert.equal(persistentTask.status, "failed");
  assert.equal(persistentTask.attempts, 3);
  assert.equal(persistentTask.lastError, "SMTP 550 Mailbox unavailable");
});
