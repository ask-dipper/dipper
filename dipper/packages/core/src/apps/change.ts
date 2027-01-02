// A change to an app's settings, made in its file and committed like a publish
// (concept/interface.md#app-and-hub-pages, concept/edit-lifecycle.md).
import { parse } from "yaml";
import type { AccessNames } from "../access/access.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { repoText } from "../repo/files.ts";
import { checkApp } from "./check.ts";
import { editYaml, type KeyChange } from "./edit.ts";
import { appFile } from "./files.ts";
import { checkSharing } from "./validate.ts";
import type { App } from "@dipper/contracts";

/** A change to the settings of an app. */
export interface Change {
  /**
   * Opens it for the person, and throws unless they may make this change. It runs once the
   * change holds the repo's lock, so it judges the file as it is then, not as it was when the
   * command arrived: a rename that waited behind a lock is refused by that lock.
   */
  readonly open: (context: Context, id: string) => Promise<App>;
  /** The top-level keys of its file to set or remove, given the app as it is. */
  readonly keys: (app: App) => readonly KeyChange[];
  /** The commit's one line for it as it was, such as: Rename app "Weekly sales" to "Sales by week". */
  readonly message: (app: App) => string;
  /** The groups and scopes to check in Cube when visibility changes. */
  readonly sharing?: AccessNames;
}

/** Plan the settings edit against a particular version of the file. */
function planned(
  context: Context,
  id: string,
  { before, app, change }: { before: string | undefined; app: App; change: Change },
) {
  if (before === undefined) {
    throw new CommandError("not_found", `There is no app ${id}.`);
  }
  const text = editYaml(before, change.keys(app));
  const checked = checkApp(parse(text), context.weekStart);
  if (!checked.ok) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  return { text, result: checked.app };
}

/**
 * Changes the app's file and returns the app as it now reads. Network checks run before the lock.
 * A checked edit commits only if its source text still matches and the person can still edit it.
 */
export async function changeApp(
  context: Context,
  id: string,
  change: Change,
): Promise<{ app: App; restricted?: string[] }> {
  const file = appFile(id);
  if (change.sharing === undefined) {
    const app = await changeRepoFile(context, file, async (before) => {
      const current = await change.open(context, id);
      const next = planned(context, id, { before, app: current, change });
      return { ...next, message: change.message(current) };
    });
    return { app };
  }

  const checkedText = await repoText(context.repoDir, file);
  const opened = await change.open(context, id);
  const ready = planned(context, id, { before: checkedText, app: opened, change });
  const { problems, restricted } = await checkSharing(ready.result, context.cube, change.sharing);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
  const app = await changeRepoFile(context, file, async (before) => {
    const current = await change.open(context, id);
    if (before !== checkedText) {
      throw new CommandError(
        "conflict",
        `App ${id} changed while its settings were being checked. Try again.`,
      );
    }
    return { ...ready, message: change.message(current) };
  });
  return { app, restricted };
}
