/**
 * F104: Pure magic-byte and dimension validation for company logos.
 * Refuses SVG, GIF, WebP, executables, or renamed text files.
 * Enforces size <= 1 MB and dimensions 64px - 1024px.
 */

export interface LogoValidationResult {
  format: "png" | "jpeg";
  width: number;
  height: number;
  sizeBytes: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_SIZE_BYTES = 1024 * 1024; // 1 MB
const MIN_DIMENSION = 64;
const MAX_DIMENSION = 1024;

export function validateLogoBytes(bytes: Uint8Array): LogoValidationResult {
  const sizeBytes = bytes.byteLength;

  if (sizeBytes > MAX_SIZE_BYTES) {
    throw new Error(
      `Image file size (${(sizeBytes / 1024).toFixed(1)} KB) exceeds the maximum allowed limit of 1 MB.`,
    );
  }

  if (sizeBytes < 24) {
    throw new Error(
      "Invalid file format. Only valid PNG and JPEG images are allowed (SVG, GIF, WebP and renamed files are refused).",
    );
  }

  // Check PNG
  const isPng = PNG_SIGNATURE.every((b, i) => bytes[i] === b);

  // Check JPEG
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

  if (!isPng && !isJpeg) {
    throw new Error(
      "Invalid file format. Only valid PNG and JPEG images are allowed (SVG, GIF, WebP and renamed files are refused).",
    );
  }

  let width = 0;
  let height = 0;

  if (isPng) {
    // In PNG, IHDR chunk is located at byte offset 12-28
    // Width is at offset 16-19, Height is at offset 20-23 (32-bit big endian)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    width = view.getUint32(16, false);
    height = view.getUint32(20, false);
  } else {
    // In JPEG, scan for Start of Frame (SOF) marker
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset < bytes.byteLength - 8) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = bytes[offset + 1];
      // SOF0 (0xC0), SOF1 (0xC1), SOF2 (0xC2), SOF3 (0xC3),
      // SOF5 (0xC5), SOF6 (0xC6), SOF7 (0xC7),
      // SOF9 (0xC9), SOF10 (0xCA), SOF11 (0xCB),
      // SOF13 (0xCD), SOF14 (0xCE), SOF15 (0xCF)
      if (
        marker &&
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 && // DHT
        marker !== 0xc8 && // JPG
        marker !== 0xcc // DAC
      ) {
        // Height is at offset + 5, Width is at offset + 7 (16-bit big endian)
        height = view.getUint16(offset + 5, false);
        width = view.getUint16(offset + 7, false);
        break;
      } else {
        const markerLength = view.getUint16(offset + 2, false);
        offset += 2 + markerLength;
      }
    }
  }

  if (width <= 0 || height <= 0) {
    throw new Error("Unable to parse image dimensions from the file header.");
  }

  if (width < MIN_DIMENSION || height < MIN_DIMENSION) {
    throw new Error(
      `Image dimensions (${width}x${height} px) are too small. Minimum required dimensions are ${MIN_DIMENSION}x${MIN_DIMENSION} pixels.`,
    );
  }

  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new Error(
      `Image dimensions (${width}x${height} px) are too large. Maximum allowed dimensions are ${MAX_DIMENSION}x${MAX_DIMENSION} pixels.`,
    );
  }

  return {
    format: isPng ? "png" : "jpeg",
    width,
    height,
    sizeBytes,
  };
}
