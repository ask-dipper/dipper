// The links `check:docs` leaves to `check:links`: those to files that aren't Dipper's own, such as
// Pipelines' docs. check.yml runs `check:docs` and contract.yml `check:links`, so a file renamed in
// Pipelines can't hold back Dipper's releases (docs/release-policy.md).
import { resolve } from "node:path";
import { OWN_PATHS, ROOT } from "./files.ts";

const others = OWN_PATHS.filter((path) => path.startsWith(":!")).map((path) =>
  resolve(ROOT, path.slice(2)).replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`),
);

/** Matches the absolute path of each such file, with any heading after it. */
export const NOT_OWN = new RegExp(`^(?:${others.join("|")})(?:[/#]|$)`);
