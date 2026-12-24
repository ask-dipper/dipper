// What `check:docs` checks. `check:links` runs without this config, so it skips no link.
import { NOT_OWN } from "./scripts/checks/docs-links.ts";

export default {
  plugins: [["remark-validate-links", { repository: false, skipPathPatterns: [NOT_OWN] }]],
};
