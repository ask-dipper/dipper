import { readFileSync } from "node:fs";

// restart.sh verifies each nightly checkout and names it after the resolved commit. Report that
// build even if the tag has moved since startup. VERSION always names the last stable release.
const root = new URL("../../../", import.meta.url);
const nightly = /\/releases\/(nightly-[0-9a-f]{12})[0-9a-f]{28}\/$/u.exec(root.pathname);

export const version: string =
  nightly?.[1] ?? readFileSync(new URL("VERSION", root), "utf8").trim();
