// Keep file names, headings and data on this page. Don't even build the CSV until the
// server confirms that the person can still open the subject and the audit write succeeded.
import Type from "typebox";
import { run } from "./api.ts";
import { download } from "./download.ts";

type Source =
  | { conversation: string; call: string; revision?: string }
  | { app: string; component: string; draft: boolean; revision: string }
  | { app: string; draft: boolean };

export async function browserCsv(
  source: Source,
  rows: number,
  filename: string,
  make: () => string,
): Promise<void> {
  await run("export.browser", { ...source, rows }, Type.Object({ recorded: Type.Literal(true) }));
  download(filename, filename.endsWith(".csv") ? "text/csv" : "text/plain", new Blob([make()]));
}
