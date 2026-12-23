// The links `check:docs` leaves to `check:links`: those to files outside dipper/, such as
// Pipelines' docs. dipper.yml runs `check:docs` and contract.yml `check:links`, so a file renamed in
// Pipelines can't hold back Dipper's releases (docs/release-policy.md).
import { ROOT } from "./files.ts";

const own = ROOT.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);

/** Matches every absolute path outside dipper/. */
export const NOT_OWN = new RegExp(`^(?!${own}/)`);
