import { describe, expect, it } from "bun:test";
import { validateLogoBytes } from "@/lib/logo-validation";
import { buildPdf, loadLogoBytes } from "@/lib/pdf.server";

function createTestPng(
  width: number,
  height: number,
  sizePadding = 0,
): Uint8Array {
  // 8 byte signature + 4 byte len + 4 byte 'IHDR' + 13 byte data + 4 byte CRC
  const header = new Uint8Array(33 + sizePadding);
  // PNG signature
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(header.buffer);
  // IHDR chunk length = 13
  view.setUint32(8, 13, false);
  // 'IHDR'
  header.set([0x49, 0x48, 0x44, 0x52], 12);
  // Width & Height
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  // Bit depth 8, color type 2 (RGB), compression 0, filter 0, interlace 0
  header.set([8, 2, 0, 0, 0], 24);
  // Fake CRC
  view.setUint32(29, 0x12345678, false);
  return header;
}

function createTestJpeg(
  width: number,
  height: number,
  sizePadding = 0,
): Uint8Array {
  // SOI (2) + APP0 (18) + SOF0 (19) + EOI (2) = 41 bytes
  const bytes = new Uint8Array(41 + sizePadding);
  const view = new DataView(bytes.buffer);

  // SOI
  bytes[0] = 0xff;
  bytes[1] = 0xd8;

  // APP0
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  view.setUint16(4, 16, false); // length 16
  // 'JFIF\0'
  bytes.set([0x4a, 0x46, 0x49, 0x46, 0x00], 6);

  // SOF0 (0xFFC0)
  bytes[20] = 0xff;
  bytes[21] = 0xc0;
  view.setUint16(22, 17, false); // length 17
  bytes[24] = 8; // precision 8
  view.setUint16(25, height, false); // height at offset 25 (offset + 5)
  view.setUint16(27, width, false); // width at offset 27 (offset + 7)
  bytes[29] = 3; // 3 components (RGB)

  // EOI at end
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9;

  return bytes;
}

describe("F104 - Logo Upload Validation & Storage", () => {
  it("validates a conforming PNG file and extracts dimensions", () => {
    const png = createTestPng(200, 150);
    const result = validateLogoBytes(png);
    expect(result.format).toBe("png");
    expect(result.width).toBe(200);
    expect(result.height).toBe(150);
    expect(result.sizeBytes).toBe(png.byteLength);
  });

  it("validates a conforming JPEG file and extracts dimensions", () => {
    const jpeg = createTestJpeg(320, 240);
    const result = validateLogoBytes(jpeg);
    expect(result.format).toBe("jpeg");
    expect(result.width).toBe(320);
    expect(result.height).toBe(240);
    expect(result.sizeBytes).toBe(jpeg.byteLength);
  });

  it("refuses files exceeding the 1 MB size limit", () => {
    // 1 MB + 10 bytes
    const oversized = createTestPng(128, 128, 1024 * 1024 + 10);
    expect(() => validateLogoBytes(oversized)).toThrow(
      /exceeds the maximum allowed limit of 1 MB/,
    );
  });

  it("refuses files smaller than 64px in either dimension", () => {
    const smallPng = createTestPng(48, 128);
    expect(() => validateLogoBytes(smallPng)).toThrow(
      /Minimum required dimensions are 64x64 pixels/,
    );

    const smallJpeg = createTestJpeg(128, 32);
    expect(() => validateLogoBytes(smallJpeg)).toThrow(
      /Minimum required dimensions are 64x64 pixels/,
    );
  });

  it("refuses files larger than 1024px in either dimension", () => {
    const largePng = createTestPng(1200, 500);
    expect(() => validateLogoBytes(largePng)).toThrow(
      /Maximum allowed dimensions are 1024x1024 pixels/,
    );

    const largeJpeg = createTestJpeg(500, 1080);
    expect(() => validateLogoBytes(largeJpeg)).toThrow(
      /Maximum allowed dimensions are 1024x1024 pixels/,
    );
  });

  it("refuses non-PNG/JPEG formats: SVG, GIF, WebP, and renamed text", () => {
    // SVG
    const svgBytes = new TextEncoder().encode(
      "<svg xmlns='http://www.w3.org/2000/svg'><circle/></svg>",
    );
    expect(() => validateLogoBytes(svgBytes)).toThrow(
      /Only valid PNG and JPEG images are allowed/,
    );

    // GIF89a
    const gifBytes = new Uint8Array([
      0x47,
      0x49,
      0x46,
      0x38,
      0x39,
      0x61,
      0x40,
      0x00,
      0x40,
      0x00,
      ...new Array(20).fill(0),
    ]);
    expect(() => validateLogoBytes(gifBytes)).toThrow(
      /Only valid PNG and JPEG images are allowed/,
    );

    // WebP (RIFF....WEBP)
    const webpBytes = new Uint8Array([
      0x52,
      0x49,
      0x46,
      0x46,
      0x00,
      0x00,
      0x00,
      0x00,
      0x57,
      0x45,
      0x42,
      0x50,
      ...new Array(20).fill(0),
    ]);
    expect(() => validateLogoBytes(webpBytes)).toThrow(
      /Only valid PNG and JPEG images are allowed/,
    );

    // Renamed text file
    const txtBytes = new TextEncoder().encode(
      "Not an image, just some plain text renamed to logo.png",
    );
    expect(() => validateLogoBytes(txtBytes)).toThrow(
      /Only valid PNG and JPEG images are allowed/,
    );
  });
});

describe("F104 - PDF Image Embedding", () => {
  it("generates a valid PDF with DCTDecode image XObject", () => {
    const jpeg = createTestJpeg(200, 100);
    const pdfBytes = buildPdf([
      {
        kind: "image",
        jpegBytes: jpeg,
        width: 140,
        height: 70,
      },
      {
        kind: "text",
        text: "Acme Corporation",
        size: 16,
        bold: true,
      },
    ]);

    const pdfString = new TextDecoder("latin1").decode(pdfBytes);

    // Assert standard PDF structure
    expect(pdfString.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfString).toContain("/XObject << /Im1 12 0 R >>");
    expect(pdfString).toContain("/Filter /DCTDecode");
    expect(pdfString).toContain("/Width 140");
    expect(pdfString).toContain("/Height 70");
    expect(pdfString).toContain("/Im1 Do");
    expect(pdfString).toContain("%%EOF");
  });

  it("loadLogoBytes parses data URI and scales aspect ratio proportionally", async () => {
    const jpeg = createTestJpeg(280, 140); // 2:1 aspect ratio
    const base64 = Buffer.from(jpeg).toString("base64");
    const dataUri = `data:image/jpeg;base64,${base64}`;

    const loaded = await loadLogoBytes(dataUri);
    expect(loaded).not.toBeNull();
    if (!loaded) return;

    // Max height is 36 pt, 2:1 ratio gives width = 72 pt
    expect(loaded.height).toBe(36);
    expect(loaded.width).toBe(72);
    expect(loaded.bytes.byteLength).toBe(jpeg.byteLength);
  });

  it("loadLogoBytes returns null on null or invalid input without throwing", async () => {
    expect(await loadLogoBytes(null)).toBeNull();
    expect(await loadLogoBytes(undefined)).toBeNull();
    expect(await loadLogoBytes("")).toBeNull();
    expect(await loadLogoBytes("data:text/plain;base64,invalid")).toBeNull();
  });
});
