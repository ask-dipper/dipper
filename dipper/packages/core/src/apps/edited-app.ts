// The app a file holds, before and after an edit, for other packages' tests: the page draws an
// edit before app.edit answers, and its tests hold it to the same result.
import type { App, AppOp } from "@dipper/contracts";
import { appIn, formatted } from "./drafts/replay.ts";
import { applyOp } from "./ops/apply.ts";

export function editedApp(yaml: string, op?: AppOp): App {
  const doc = formatted(yaml);
  const app = appIn(doc, "sunday");
  if (op !== undefined) {
    return applyOp({ doc, app }, op, "sunday").app;
  }
  if (app === undefined) {
    throw new Error("The app has problems.");
  }
  return app;
}
