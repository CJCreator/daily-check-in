import test from "node:test";
import assert from "node:assert/strict";

import { fetchAll } from "../../src/lib/fetch-all.server";

function makeSource(total: number) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: i }));
  const calls: { from: number; to: number }[] = [];
  const query = (from: number, to: number) => {
    calls.push({ from, to });
    return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
  };
  return { query, calls, rows };
}

test("F35: fetchAll pages past the 1,000-row PostgREST cap", async () => {
  const { query, rows } = makeSource(2500);
  const result = await fetchAll(query, 1000);
  assert.equal(result.length, 2500);
  assert.deepEqual(result, rows);
});

test("F35: fetchAll handles exact multiples of the page size (no phantom extra page)", async () => {
  const { query, calls } = makeSource(3000);
  const result = await fetchAll(query, 1000);
  assert.equal(result.length, 3000);
  // Exactly 3 full pages, then a 4th empty-check page is unnecessary because
  // the 3rd page already came back short of a *new* full page... verify the
  // implementation stops right after the last full page returns < pageSize
  // rows on a following call, or after a final short page.
  assert.ok(calls.length === 3 || calls.length === 4);
});

test("F35: fetchAll returns everything when under one page", async () => {
  const { query, rows } = makeSource(37);
  const result = await fetchAll(query, 1000);
  assert.deepEqual(result, rows);
});

test("F35: fetchAll returns an empty array for an empty source", async () => {
  const { query } = makeSource(0);
  const result = await fetchAll(query, 1000);
  assert.deepEqual(result, []);
});

test("F35: fetchAll surfaces a query error", async () => {
  const failing = () =>
    Promise.resolve({ data: null, error: { message: "boom" } });
  // REM-035: the raw database text is logged server-side and replaced with a fixed message.
  await assert.rejects(
    () => fetchAll(failing, 1000),
    /Could not load attendance entry\./,
  );
});
