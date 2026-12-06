// A change to an app's settings, made in its file and committed like a publish
// (concept/interface.md#app-and-hub-pages, concept/edit-lifecycle.md).
import { parse } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../change-repo.ts";
import { checkApp } from "./check.ts";
import { editYaml, type KeyChange } from "./edit.ts";
import { appFile } from "./files.ts";
import type { App } from "@dipper/contracts";

/** A change to the settings of an app. */
export interface Change {
  /**
   * Opens it for the person, and throws unless they may make this change. It runs once the
   * change holds the repo's lock, so it judges the file as it is then, not as it was when the
   * command arrived: a rename that waited behind a lock is refused by that lock.
   */
  readonly open: (context: Context, id: string) => Promise<App>;
  /** The top-level keys of its file to set or remove. */
  readonly keys: readonly KeyChange[];
  /** The commit's one line for it as it was, such as: Rename app "Weekly sales" to "Sales by week". */
  readonly message: (app: App) => string;
  /** Problems with the changed app that its own file can't show, such as what Cube allows. */
  readonly check?: (app: App) => Promise<readonly string[]>;
}

/**
 * Changes the app's file and returns the app as it now reads. `check` throws to refuse the change,
 * which isn't written then. Where the client repo is its own git repo, the change is committed as
 * the person; elsewhere it is only written. A change that alters nothing writes and commits
 * nothing. Changes to one client repo run one at a time, so each reads the file the one before it
 * left.
 */
export async function changeApp(context: Context, id: string, change: Change): Promise<App> {
  return changeRepoFile(context, appFile(id), async (before) => {
    const current = await change.open(context, id);
    if (before === undefined) {
      throw new CommandError("not_found", `There is no app ${id}.`);
    }
    const text = editYaml(before, change.keys);
    const checked = checkApp(parse(text), context.weekStart);
    const problems = checked.ok ? ((await change.check?.(checked.app)) ?? []) : checked.problems;
    if (!checked.ok || problems.length > 0) {
      throw new CommandError("invalid_input", problems.join(" "));
    }
    return { text, message: change.message(current), result: checked.app };
  });
}
