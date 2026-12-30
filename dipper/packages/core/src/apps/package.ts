// What an app's code may use at run time, whether the app is custom or a grid app with cards drawn by
// code: what it may do, the tables it saves in, and its functions' files.
import type { App, CustomCapabilities, CustomTableSchema } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { ifRefused } from "../errors.ts";
import { capabilitiesOf } from "./capabilities.ts";
import { appCodeIn } from "./components/code.ts";
import { parseTablesIn } from "./custom/check.ts";
import { readCustomPackage } from "./custom/draft.ts";
import { appWithCode } from "./drafts/draft.ts";
import { findApp } from "./files.ts";

export interface AppPackage {
  readonly app: App;
  readonly capabilities: CustomCapabilities;
  readonly tables: readonly CustomTableSchema[];
  /** The functions' and the tables' files, by their paths in the app's folder. */
  readonly files: Readonly<Record<string, string>>;
}

/** Whether the app draws its own page, as it is or in the draft it was never published from. */
async function drawsItself(context: Context, id: string, draft: boolean): Promise<boolean> {
  const held = draft ? (await context.drafts?.get(id))?.draft : undefined;
  if (held?.custom !== undefined) {
    return true;
  }
  const app = await findApp(context, id).catch(ifRefused(undefined, "not_found"));
  return app?.custom !== undefined;
}

/** Opens the app with the person's own access, as published or from its draft. */
export async function readPackage(
  context: Context,
  id: string,
  draft = false,
): Promise<AppPackage> {
  if (await drawsItself(context, id, draft)) {
    const { app, tables, files } = await readCustomPackage(context, id, draft);
    return { app, capabilities: capabilitiesOf(app), tables, files };
  }
  const { app, files } = await appWithCode(context, id, draft);
  const own = appCodeIn(files);
  return {
    app,
    capabilities: capabilitiesOf(app),
    tables: Object.values(parseTablesIn(own).tables),
    files: own,
  };
}
