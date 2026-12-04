// CSV files in the ask box (concept/data-stack.md#seeds): which files are CSV, how one is read to
// send, and how its size reads. The server checks each file again, and keeps it so its rows never
// pass through the AI model.
import { base64Of } from "./shrink-image.ts";
import { MAX_FILE_BYTES, MAX_FILES, type CsvFile } from "@dipper/agent/browser";

/** Why a CSV file wasn't taken. */
export const TOO_MANY_FILES = `A message holds up to ${String(MAX_FILES)} CSV files.`;
export const UNREADABLE_FILE = "That file couldn't be added.";

/** Whether a file is CSV, by its type or its name, since browsers often give CSV no type. */
export const isCsv = (file: File): boolean =>
  file.type === "text/csv" || file.name.toLowerCase().endsWith(".csv");

/** A size in bytes as a person reads it, such as 1.2 MB. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) {
    return `${String(bytes)} bytes`;
  }
  const [value, unit] = bytes < 1_000_000 ? [bytes / 1000, "KB"] : [bytes / 1_000_000, "MB"];
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${unit}`;
}

/** Why the file is too large to send, or undefined when it isn't. */
export const tooLarge = (file: File): string | undefined =>
  file.size > MAX_FILE_BYTES
    ? `${file.name} is ${sizeText(file.size)}. An attached CSV file holds up to ${sizeText(MAX_FILE_BYTES)}.`
    : undefined;

/** The file as a message carries it. */
export async function readCsv(file: File): Promise<CsvFile> {
  return { name: file.name, base64: await base64Of(file) };
}

/** How many bytes a file sent as base64 holds. */
export function bytesOf({ base64 }: CsvFile): number {
  const padding = base64.endsWith("==") ? 2 : Number(base64.endsWith("="));
  return (base64.length / 4) * 3 - padding;
}
