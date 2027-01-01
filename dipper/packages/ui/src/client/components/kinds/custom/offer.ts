// "Export what's shown": the CSV of rows a custom component worked out. Dipper writes the file, so
// the code can't start a download or choose anything but the name, columns and rows.
import { csvHeader, csvRows } from "@dipper/core/browser";
import type { Download } from "../../exports.tsx";
import { browserCsv } from "../../../browser-csv.ts";
import type { Offer } from "../../../custom-code/frame-messages.ts";

/** A file name with nothing a file system or browser reads as more than a name. */
export function offerFilename(name: string): string {
  const plain = name
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${plain === "" ? "shown" : plain}.csv`;
}

export function offerCsv({ columns, rows }: Offer): string {
  const written = columns.map((column) => {
    const { name, title = name } = typeof column === "string" ? { name: column } : column;
    return { name, title, shortTitle: title, type: "string" as const };
  });
  return csvHeader(written, false) + csvRows(written, rows, undefined);
}

/** The menu's item for the rows, or undefined while the component offers none. */
export function offerDownload(
  offer: Offer | null,
  source: Parameters<typeof browserCsv>[0],
): Download | undefined {
  return offer === null
    ? undefined
    : {
        label: "what’s shown",
        working: "Preparing the CSV.",
        run: async () =>
          browserCsv(source, offer.rows.length, offerFilename(offer.name), () => offerCsv(offer)),
      };
}
