// What version.list and version.restore need of each kind of thing that keeps earlier versions in
// the client repo's git history (concept/edit-lifecycle.md#history-and-restore).
import type { TSchema } from "typebox";
import type { Context } from "../command.ts";
import type { FileCommit } from "../repo/git.ts";

interface Restoring {
  readonly name: string;
  readonly commit: string;
  /** True to discard the changes its draft has. */
  readonly replace: boolean;
  /** The draft's version the caller read. */
  readonly version?: number | undefined;
}

export interface VersionKind {
  readonly noun: string;
  /** What its name must look like. */
  readonly name: TSchema;
  /** What a restore returns. */
  readonly output: TSchema;
  list(context: Context, name: string): Promise<FileCommit[]>;
  /** Checks who may restore it, past the editor role every restore needs. */
  restore(context: Context, asked: Restoring): Promise<unknown>;
}
