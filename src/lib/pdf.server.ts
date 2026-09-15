/**
 * Tiny dependency-free PDF writer. Enough for a one-page payslip: Helvetica
 * text lines plus horizontal rules. Runs in the Worker runtime (no native deps).
 */

export type PdfLine =
  | { kind: "text"; text: string; size?: number; bold?: boolean; indent?: number }
  | { kind: "rule" }
  | { kind: "gap"; height?: number };

const PAGE_WIDTH = 595.28; // A4
const PAGE_HEIGHT = 841.89;
const MARGIN = 56;

function escapeText(value: string): string {
  return (
    value
      // eslint-disable-next-line no-control-regex
      .replace(/[^\x20-\x7E]/g, "?")
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)")
  );
}

function buildContent(lines: PdfLine[]): string {
  let y = PAGE_HEIGHT - MARGIN;
  const ops: string[] = [];
  for (const line of lines) {
    if (line.kind === "gap") {
      y -= line.height ?? 10;
      continue;
    }
    if (line.kind === "rule") {
      y -= 6;
      ops.push(
        `0.8 w 0.75 0.78 0.82 RG ${MARGIN} ${y.toFixed(2)} m ${(PAGE_WIDTH - MARGIN).toFixed(2)} ${y.toFixed(2)} l S`,
      );
      y -= 10;
      continue;
    }
    const size = line.size ?? 10;
    y -= size + 4;
    const font = line.bold ? "/F2" : "/F1";
    const x = MARGIN + (line.indent ?? 0);
    ops.push(
      `BT ${font} ${size} Tf 0.07 0.09 0.13 rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${escapeText(line.text)}) Tj ET`,
    );
  }
  return ops.join("\n");
}

export function buildPdf(lines: PdfLine[]): Uint8Array {
  const content = buildContent(lines);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
