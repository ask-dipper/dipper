import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// restart.sh verifies each nightly checkout and names it after the resolved commit; Dipper is in its dipper/. Report that
// build even if the tag has moved since startup. VERSION always names the last stable release.
const root = new URL("../../../", import.meta.url);
const nightly = /\/(nightly-[0-9a-f]{12})[0-9a-f]{28}\/dipper\/$/u.exec(root.pathname);

export const version: string =
  nightly?.[1] ?? readFileSync(new URL("VERSION", root), "utf8").trim();

/** Path to this Dipper checkout's CHANGELOG.md, used as a local fallback when GitHub is unreachable. */
export const changelogPath: string = fileURLToPath(new URL("CHANGELOG.md", root));
