import ExcelJS from "exceljs";

export async function buildPayrollRegisterXlsx(
  header: string[],
  dataRows: (string | number)[][],
): Promise<string> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Payroll Register");
  sheet.addRows([header, ...dataRows]);
  const buffer = await book.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}

export async function buildBankPayoutBatchXlsx(
  header: string[],
  dataRows: (string | number)[][],
): Promise<string> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Bank Payout Batch");
  sheet.addRows([header, ...dataRows]);
  const buffer = await book.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}
