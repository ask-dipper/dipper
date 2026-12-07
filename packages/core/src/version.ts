import { readFileSync } from "node:fs";

/**
 * Dipper's release: the repo's VERSION file, which a release raises (docs/release-policy.md). A
 * checkout of a release tag reports that release, and a checkout between releases the last one.
 */
export const version: string = readFileSync(
  new URL("../../../VERSION", import.meta.url),
  "utf8",
).trim();
