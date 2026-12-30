/** Items 72 and 74: real workbooks through the real reader, then the real row checks. */
import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";

import { readSheetDate } from "../../src/lib/bulk-dates";
import { SALARY_BULK_SPEC } from "../../src/lib/bulk-salaries";
import {
  parseBulkWorkbook,
  parseHeaderedWorkbook,
} from "../../src/lib/bulk-upload.server";
import { readHolidayImport } from "../../src/lib/holidays-import";

async function workbook(
  cells: { value: ExcelJS.CellValue; numFmt?: string }[],
  date1904 = false,
) {
  const book = new ExcelJS.Workbook();
  book.properties.date1904 = date1904;
  const sheet = book.addWorksheet("Salaries");
  sheet.addRow(["Employee ID", "Email", "Base Salary", "Effective From"]);
  cells.forEach((c, i) => {
    const row = sheet.addRow([`EMP-${i + 1}`, "", 60000]);
    const cell = row.getCell(4);
    cell.value = c.value;
    if (c.numFmt) cell.numFmt = c.numFmt;
  });
  return new Uint8Array(await book.xlsx.writeBuffer());
}
const read = async (bytes: Uint8Array) =>
  (await parseBulkWorkbook(bytes, SALARY_BULK_SPEC)).map((r) =>
    readSheetDate(r["effective_from"] ?? ""),
  );
const sep1 = new Date(Date.UTC(2026, 8, 1));

describe("real Excel date cells", () => {
  test("the display format never changes the day read", async () => {
    const formats = [
      "mm/dd/yyyy",
      "m/d/yy",
      "dd/mm/yyyy",
      "[$-409]d-mmm-yy;@",
      "[$-14009]dd/mm/yyyy;@",
      "yyyy-mm-dd",
      "mmmm d, yyyy",
      'dd "of" mmm yyyy',
    ];
    const got = await read(
      await workbook(formats.map((numFmt) => ({ value: sep1, numFmt }))),
    );
    expect(got).toEqual(formats.map(() => "2026-09-01"));
  });
  test("time of day, formulas and the 1904 date system", async () => {
    expect(
      await read(
        await workbook([
          {
            value: new Date(Date.UTC(2026, 8, 1, 23, 59, 59)),
            numFmt: "dd/mm/yyyy hh:mm",
          },
          {
            value: new Date(Date.UTC(2026, 8, 1, 0, 0, 1)),
            numFmt: "dd/mm/yyyy",
          },
          {
            value: { formula: "DATE(2026,9,1)", result: sep1 } as any,
            numFmt: "mm/dd/yyyy",
          },
        ]),
      ),
    ).toEqual(["2026-09-01", "2026-09-01", "2026-09-01"]);
    expect(
      await read(await workbook([{ value: sep1, numFmt: "mm/dd/yyyy" }], true)),
    ).toEqual(["2026-09-01"]);
  });
  test("a date shown as a plain number is refused, not misread", async () => {
    expect(await read(await workbook([{ value: 46266 }]))).toEqual([null]);
  });
});

test("typed text, in a workbook, a CSV and the holiday import", async () => {
  const shapes: [string, string | null][] = [
    ["1/9/2026", "2026-09-01"],
    ["2026-09-01", "2026-09-01"],
    ["13/01/2026", "2026-01-13"],
    [" 01/09/2026 ", "2026-09-01"],
    ["01/09/2026\u00a0", "2026-09-01"],
    ["29/02/2028", "2028-02-29"],
    ["01/13/2026", null],
    ["01-Sep-2026", null],
    ["01.09.2026", null],
    ["01/09/26", null],
    ["29/02/2026", null],
    ["2026-09-01T00:00:00Z", null],
  ];
  const want = shapes.map((s) => s[1]);
  expect(
    await read(await workbook(shapes.map(([value]) => ({ value })))),
  ).toEqual(want);
  const csv = [
    "Employee ID,Email,Base Salary,Effective From",
    ...shapes.map(([v], i) => `EMP-${i + 1},,60000,${v}`),
  ].join("\r\n");
  expect(await read(new TextEncoder().encode("\ufeff" + csv))).toEqual(want);

  const holidays = await parseHeaderedWorkbook(
    new TextEncoder().encode(
      ["Date,Name", ...shapes.map(([v]) => `${v},Holiday`)].join("\n"),
    ),
    undefined,
    "__row",
  );
  const result = readHolidayImport(holidays);
  expect(result.holidays.map((h) => h.holiday_date)).toEqual(
    want.filter((d): d is string => !!d),
  );
  expect(result.refused.map((r) => r.split(",")[0])).toEqual(
    want.flatMap((d, i) => (d ? [] : [`Row ${i + 2}`])),
  );
});
