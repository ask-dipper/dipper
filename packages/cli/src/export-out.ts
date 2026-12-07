// Writes an export.app result to disk when --out is given, keeping base64 out of stdout.
import { writeFileSync } from "node:fs";
import type { Envelope } from "@dipper/core";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface ExportWritten {
  readonly path: string;
  readonly type: string;
  readonly size: number;
  readonly width?: number;
  readonly height?: number;
  readonly pages?: number;
}

function exportedOf(value: unknown): { type: string; base64: string } | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const type: unknown = Reflect.get(value, "type");
  const base64: unknown = Reflect.get(value, "base64");
  if (typeof type !== "string" || typeof base64 !== "string") {
    return undefined;
  }
  return { type, base64 };
}

function pngDimensions(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.byteLength < 24) {
    return undefined;
  }
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return undefined;
  }
  if (bytes.subarray(12, 16).toString("ascii") !== "IHDR") {
    return undefined;
  }
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

function pdfPages(bytes: Buffer): number | undefined {
  const matches = bytes.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g);
  return matches !== null && matches.length > 0 ? matches.length : undefined;
}

function dimensionsOf(
  type: string,
  bytes: Buffer,
): Pick<ExportWritten, "width" | "height" | "pages"> {
  if (type === "image/png") {
    return pngDimensions(bytes) ?? {};
  }
  if (type === "application/pdf") {
    const pages = pdfPages(bytes);
    return pages === undefined ? {} : { pages };
  }
  return {};
}

export function writeExportFile(
  outPath: string,
  envelope: Extract<Envelope, { readonly ok: true }>,
): { ok: true; written: ExportWritten } | { ok: false; message: string } {
  const exported = exportedOf(envelope.result);
  if (exported === undefined) {
    return { ok: false, message: "export.app did not return an exported file." };
  }
  const bytes = Buffer.from(exported.base64, "base64");
  try {
    writeFileSync(outPath, bytes);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `Couldn't write ${outPath}: ${message}` };
  }
  return {
    ok: true,
    written: {
      path: outPath,
      type: exported.type,
      size: bytes.byteLength,
      ...dimensionsOf(exported.type, bytes),
    },
  };
}
