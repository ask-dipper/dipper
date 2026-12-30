// What converting a client repo's old files would do. Each kind of file plans its own part, and
// commands/context-upgrade.ts writes them together.
import type { FileChange } from "./change.ts";

export interface UpgradePlan {
  /** Each document it makes, without what the document says. */
  readonly files: readonly {
    readonly kind: "term" | "instruction";
    readonly from: string;
    readonly to: string;
    /** Whether Dipper made the title from the name, so a person should look at it. */
    readonly derivedTitle: boolean;
  }[];
  /** Every file to write or remove, those an earlier try already wrote included. */
  readonly changes: readonly FileChange[];
  readonly problems: readonly { readonly file: string; readonly problem: string }[];
}
