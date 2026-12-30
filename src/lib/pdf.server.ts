/**
 * Tiny dependency-free PDF writer with Unicode (Type0/CIDFont/ToUnicode)
 * and JPEG XObject support.
 * Runs in the Worker runtime (no native deps).
 */

import type { PdfLine } from "@/lib/pdf";

export type { PdfLine };

const PAGE_WIDTH = 595.28; // A4
const PAGE_HEIGHT = 841.89;
const MARGIN = 56;
// Lower than the top margin, so a closing line or two does not take a page of its own.
const BOTTOM = 24;

export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

export function encodePdfText(value: string): string {
  let hex = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    hex += code.toString(16).padStart(4, "0");
  }
  return `<${hex}>`;
}

export function extractPdfText(pdfBytes: Uint8Array): string {
  const text = new TextDecoder("latin1").decode(pdfBytes);
  // One content stream per page; fonts and images carry no text operators.
  const streamContent = [
    ...text.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g),
  ]
    .map((m) => m[1] ?? "")
    .join("\n");

  const extractedLines: string[] = [];
  const hexRegex = /<([0-9a-fA-F]+)>\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = hexRegex.exec(streamContent)) !== null) {
    const hex = match[1] ?? "";
    let decoded = "";
    for (let i = 0; i < hex.length; i += 4) {
      const code = parseInt(hex.substring(i, i + 4), 16);
      decoded += String.fromCharCode(code);
    }
    extractedLines.push(decoded);
  }

  const literalRegex = /\(([^)]*)\)\s*Tj/g;
  while ((match = literalRegex.exec(streamContent)) !== null) {
    const lit = match[1];
    if (lit) extractedLines.push(lit.replace(/\\([()\\])/g, "$1"));
  }

  return extractedLines.join("\n");
}

interface BuildContentResult {
  /** The drawing operators, one entry per page. */
  pages: string[];
  image?:
    | {
        bytes: Uint8Array;
        width: number;
        height: number;
      }
    | undefined;
}

function buildContent(
  lines: PdfLine[],
  continued?: string,
): BuildContentResult {
  let y = PAGE_HEIGHT - MARGIN;
  let ops: string[] = [];
  const pages: string[][] = [ops];
  let embeddedImage:
    { bytes: Uint8Array; width: number; height: number } | undefined;

  /** Moves down to where the next item sits, on a new page if it would cross the bottom limit. */
  const drop = (height: number) => {
    y -= height;
    if (y >= BOTTOM || ops.length === 0) return;
    ops = [];
    pages.push(ops);
    // Room for the heading added once the number of pages is known.
    y = PAGE_HEIGHT - MARGIN - 20 - height;
  };

  for (const line of lines) {
    if (line.kind === "gap") {
      y -= line.height ?? 10;
      continue;
    }
    if (line.kind === "rule") {
      drop(6);
      ops.push(
        `0.8 w 0.75 0.78 0.82 RG ${MARGIN} ${y.toFixed(2)} m ${(PAGE_WIDTH - MARGIN).toFixed(2)} ${y.toFixed(2)} l S`,
      );
      y -= 10;
      continue;
    }
    if (line.kind === "image") {
      drop(line.height);
      const x = MARGIN + (line.indent ?? 0);
      ops.push(
        `q ${line.width.toFixed(2)} 0 0 ${line.height.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im1 Do Q`,
      );
      embeddedImage = {
        bytes: line.jpegBytes,
        width: line.width,
        height: line.height,
      };
      y -= 10;
      continue;
    }
    const size = line.size ?? 10;
    drop(size + 4);
    const font = line.bold ? "/F2" : "/F1";
    const x = MARGIN + (line.indent ?? 0);
    ops.push(
      `BT ${font} ${size} Tf 0.07 0.09 0.13 rg ${x.toFixed(2)} ${y.toFixed(2)} Td ${encodePdfText(line.text)} Tj ET`,
    );
  }

  pages.slice(1).forEach((page, i) => {
    const heading = [continued, `page ${i + 2} of ${pages.length}`]
      .filter(Boolean)
      .join("  |  ");
    page.unshift(
      `BT /F1 8 Tf 0.07 0.09 0.13 rg ${MARGIN.toFixed(2)} ${(PAGE_HEIGHT - MARGIN - 8).toFixed(2)} Td ${encodePdfText(heading)} Tj ET`,
    );
  });

  return {
    pages: pages.map((page) => page.join("\n")),
    image: embeddedImage,
  };
}

const TO_UNICODE_CMAP = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Custom-ToUnicode def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;

function concatByteChunks(chunks: (Uint8Array | string)[]): Uint8Array {
  const encoder = new TextEncoder();
  const normalized = chunks.map((c) =>
    typeof c === "string" ? encoder.encode(c) : c,
  );
  const total = normalized.reduce((acc, c) => acc + c.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const c of normalized) {
    result.set(c, offset);
    offset += c.byteLength;
  }
  return result;
}

/** `continued` names the document (who, which period) at the top of the second page onwards. */
export function buildPdf(lines: PdfLine[], continued?: string): Uint8Array {
  const { pages, image } = buildContent(lines, continued);
  const [contentBytes, ...moreContent] = pages.map((page) =>
    new TextEncoder().encode(page),
  ) as [Uint8Array, ...Uint8Array[]];
  const cmapBytes = new TextEncoder().encode(TO_UNICODE_CMAP);

  const xobjectResource = image ? " /XObject << /Im1 12 0 R >>" : "";

  const stream = (bytes: Uint8Array) =>
    concatByteChunks([
      `<< /Length ${bytes.byteLength} >>\nstream\n`,
      bytes,
      `\nendstream`,
    ]);
  const page = (contents: number) =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> /ProcSet [/PDF /Text /ImageC]${xobjectResource} >> /Contents ${contents} 0 R >>`;
  // Later pages are numbered after the fixed objects and the image, a page then its contents.
  const firstExtra = image ? 13 : 12;
  const kids = [3, ...moreContent.map((_, i) => firstExtra + i * 2)];

  // Bodies for objects 1 through 11
  const objectBodies: (string | Uint8Array)[] = [
    // 1: Catalog
    "<< /Type /Catalog /Pages 2 0 R >>",
    // 2: Pages
    `<< /Type /Pages /Kids [${kids.map((n) => `${n} 0 R`).join(" ")}] /Count ${kids.length} >>`,
    // 3: Page
    page(4),
    // 4: Contents stream
    stream(contentBytes),
    // 5: Font F1 (Type0 Unicode)
    "<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica /Encoding /Identity-H /DescendantFonts [7 0 R] /ToUnicode 9 0 R >>",
    // 6: Font F2 (Type0 Unicode Bold)
    "<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica-Bold /Encoding /Identity-H /DescendantFonts [8 0 R] /ToUnicode 9 0 R >>",
    // 7: CIDFont for F1
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Helvetica /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 10 0 R /DW 600 >>",
    // 8: CIDFont for F2
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Helvetica-Bold /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 11 0 R /DW 600 >>",
    // 9: ToUnicode CMap
    concatByteChunks([
      `<< /Length ${cmapBytes.byteLength} >>\nstream\n`,
      cmapBytes,
      `\nendstream`,
    ]),
    // 10: FontDescriptor for F1
    "<< /Type /FontDescriptor /FontName /Helvetica /Flags 32 /FontBBox [-500 -300 1200 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>",
    // 11: FontDescriptor for F2
    "<< /Type /FontDescriptor /FontName /Helvetica-Bold /Flags 32 /FontBBox [-500 -300 1200 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 120 >>",
  ];

  if (image) {
    // 12: Image XObject
    objectBodies.push(
      concatByteChunks([
        `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.byteLength} >>\nstream\n`,
        image.bytes,
        `\nendstream`,
      ]),
    );
  }

  moreContent.forEach((bytes, i) => {
    objectBodies.push(page(firstExtra + i * 2 + 1), stream(bytes));
  });

  const parts: (string | Uint8Array)[] = ["%PDF-1.4\n"];
  const offsets: number[] = [];
  let currentOffset = 9; // length of "%PDF-1.4\n"

  objectBodies.forEach((body, idx) => {
    offsets.push(currentOffset);
    const objHeader = `${idx + 1} 0 obj\n`;
    const objFooter = "\nendobj\n";

    parts.push(objHeader);
    parts.push(body);
    parts.push(objFooter);

    const bodyLen =
      typeof body === "string"
        ? new TextEncoder().encode(body).byteLength
        : body.byteLength;
    currentOffset +=
      new TextEncoder().encode(objHeader).byteLength +
      bodyLen +
      new TextEncoder().encode(objFooter).byteLength;
  });

  const xrefOffset = currentOffset;
  let xref = `xref\n0 ${objectBodies.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objectBodies.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  parts.push(xref);

  return concatByteChunks(parts);
}

/**
 * Loads and validates logo bytes for PDF letterhead embedding.
 * Returns JPEG bytes with aspect-ratio-scaled dimensions (max height 36 pt, max width 140 pt),
 * or null if no logo is configured or loading fails.
 */
export async function loadLogoBytes(
  logoPdfUrl?: string | null,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (!logoPdfUrl) return null;
  try {
    let arrayBuffer: ArrayBuffer | null = null;
    if (logoPdfUrl.startsWith("data:")) {
      const comma = logoPdfUrl.indexOf(",");
      if (comma !== -1) {
        const b64 = logoPdfUrl.slice(comma + 1);
        const buf = Buffer.from(b64, "base64");
        arrayBuffer = buf.buffer.slice(
          buf.byteOffset,
          buf.byteOffset + buf.byteLength,
        );
      }
    } else if (logoPdfUrl.includes("/branding/")) {
      const match = /\/branding\/([^/?#]+)/.exec(logoPdfUrl);
      if (match?.[1]) {
        try {
          const mod = await import("@/integrations/supabase/client.server");
          const { data, error } = await mod.supabaseAdmin.storage
            .from("branding")
            .download(match[1]);
          if (!error && data) {
            arrayBuffer = await data.arrayBuffer();
          }
        } catch {
          // ignore and fallback to fetch
        }
      }
    }

    if (!arrayBuffer) {
      const res = await fetch(logoPdfUrl, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return null;
      arrayBuffer = await res.arrayBuffer();
    }

    const bytes = new Uint8Array(arrayBuffer);
    const { validateLogoBytes } = await import("@/lib/logo-validation");
    const info = validateLogoBytes(bytes);
    if (info.format !== "jpeg") return null;

    const maxHeight = 36;
    const maxWidth = 140;
    let width = info.width;
    let height = info.height;
    const aspect = width / height;

    if (height > maxHeight) {
      height = maxHeight;
      width = height * aspect;
    }
    if (width > maxWidth) {
      width = maxWidth;
      height = width / aspect;
    }

    return {
      bytes,
      width: Math.round(width),
      height: Math.round(height),
    };
  } catch {
    return null;
  }
}
