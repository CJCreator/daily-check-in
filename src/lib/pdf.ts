/**
 * Shared PDF types (client and server).
 */

export type PdfLine =
  | {
      kind: "text";
      text: string;
      size?: number;
      bold?: boolean;
      indent?: number;
    }
  | { kind: "rule" }
  | { kind: "gap"; height?: number }
  | {
      kind: "image";
      jpegBytes: Uint8Array;
      width: number;
      height: number;
      indent?: number;
    };
