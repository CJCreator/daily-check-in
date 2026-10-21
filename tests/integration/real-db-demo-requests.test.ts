import { describe, expect, test } from "bun:test";

import { asRole, testDbUrl } from "../fixtures/real-db";

describe.skipIf(!testDbUrl)("real Postgres: demo_requests access", () => {
  test("service role can insert and read a demo request", async () => {
    const result = await asRole("service_role", async (tx) => {
      const [inserted] = await tx`
        INSERT INTO public.demo_requests
          (name, work_email, company, team_size, message, ip_hash)
        VALUES
          ('Priya Nair', 'priya@example.test', 'Acme Systems', '25-100',
           'Attendance leakage', ${"a".repeat(64)})
        RETURNING id, source, status, created_at`;

      const [read] = await tx`
        SELECT name, work_email, company, team_size, message
        FROM public.demo_requests
        WHERE id = ${inserted.id}`;

      return { inserted, read };
    });

    expect(result.inserted.source).toBe("landing");
    expect(result.inserted.status).toBe("new");
    expect(result.inserted.created_at).toBeTruthy();
    expect(result.read).toEqual({
      name: "Priya Nair",
      work_email: "priya@example.test",
      company: "Acme Systems",
      team_size: "25-100",
      message: "Attendance leakage",
    });
  });

  test("anon cannot read or write demo requests", async () => {
    await expect(
      asRole("anon", (tx) => tx`SELECT id FROM public.demo_requests`),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      asRole(
        "anon",
        (tx) =>
          tx`INSERT INTO public.demo_requests (name, work_email, company) VALUES ('Anon', 'anon@example.test', 'Anon Co')`,
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  test("authenticated users cannot read or write demo requests", async () => {
    await expect(
      asRole("authenticated", (tx) => tx`SELECT id FROM public.demo_requests`),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      asRole(
        "authenticated",
        (tx) =>
          tx`INSERT INTO public.demo_requests (name, work_email, company) VALUES ('User', 'user@example.test', 'User Co')`,
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
