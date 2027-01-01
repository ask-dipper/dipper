import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

/** The rows of a compressed SQL lookup file, which the scripts/us_*.py generators write. */
export function referenceRows(file: URL): string {
  return gunzipSync(readFileSync(file)).toString("utf8").trim();
}
