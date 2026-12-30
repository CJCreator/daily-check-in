import { describe, expect, it } from "bun:test";

import { reportableError } from "@/lib/error-capture";
import {
  buildEvent,
  createReporter,
  envelopeUrl,
  scrubPath,
  scrubText,
} from "@/lib/error-report";

const DSN = "https://abc@o1.ingest.de.sentry.io/42";

function recorder() {
  const bodies: string[] = [];
  const send = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return new Response();
  }) as unknown as typeof fetch;
  return { bodies, send };
}

describe("error reports", () => {
  it("send nothing without a DSN, or with a malformed one", async () => {
    for (const dsn of [undefined, "", "nonsense", "http://abc@host/1"]) {
      const { bodies, send } = recorder();
      await createReporter(dsn, send)(new TypeError("x"), { where: "t" });
      expect(bodies).toEqual([]);
    }
  });

  it("turn a DSN into Sentry's envelope address", () => {
    expect(envelopeUrl(DSN)).toBe(
      "https://o1.ingest.de.sentry.io/api/42/envelope/?sentry_key=abc&sentry_version=7",
    );
  });

  it("never carry our own message text, also not through the stack", () => {
    const event = JSON.stringify(
      buildEvent(new Error("Asha Rao earns 54000"), { where: "t" }),
    );
    expect(event).toContain("(message withheld)");
    expect(event).not.toContain("Asha");
    expect(event).not.toContain("54000");
  });

  it("clean the text of engine errors and the page path", () => {
    expect(scrubText(`bad "Asha" a@b.co 54000`)).toBe("bad [text] [email] 0");
    expect(scrubPath("/employees/42?name=asha")).toBe("/employees/:id");
  });

  it("send the same error once a minute", async () => {
    const { bodies, send } = recorder();
    const report = createReporter(DSN, send);
    const error = new TypeError("x");
    await report(error, { where: "t" });
    await report(error, { where: "t" });
    expect(bodies).toHaveLength(1);
  });

  it("never throw when sending fails", async () => {
    const report = createReporter(DSN, (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch);
    await report(new TypeError("x"), { where: "t" });
  });
});

describe("text that can quote a person's data", () => {
  it("withholds a JSON error, which quotes its input", () => {
    const error = new SyntaxError(
      `Unexpected token 'J', "{"name":"John Smith",..." is not valid JSON`,
    );
    expect(JSON.stringify(buildEvent(error, { where: "t" }))).not.toContain(
      "John",
    );
  });
  it("removes ids from a page address in the stack, and keeps script names", () => {
    const error = new TypeError("x");
    error.stack = [
      "TypeError: x",
      "    at a (https://app.test/employees/emp-42:1:5)",
      "    at b (https://app.test/assets/index-3wEAeqGy.js:2:7)",
    ].join("\n");
    const event = JSON.stringify(buildEvent(error, { where: "t" }));
    expect(event).toContain("https://app.test/employees/:id");
    expect(event).not.toContain("emp-42");
    expect(event).toContain("index-3wEAeqGy.js");
  });
});

describe("what the server reports", () => {
  it("skips a message to the person, logged on its own by the framework", () => {
    expect(reportableError(new Error("Pick a month."), true)).toBeNull();
  });
  it("keeps a labelled failure and any other error type", () => {
    const failed = new Error("x");
    expect(reportableError(failed, false)).toBe(failed);
    const bug = new TypeError("x");
    expect(reportableError(bug, true)).toBe(bug);
  });
  it("takes only the code from a database failure", () => {
    const error = reportableError(
      "[dbError] code=23505 message=Key (name)=(Asha) exists fallback=No",
      true,
    );
    const event = JSON.stringify(buildEvent(error, { where: "server" }));
    expect(event).toContain('"code":"23505"');
    expect(event).toContain("DatabaseError");
    expect(event).not.toContain("Asha");
  });
});
