// The app a file holds, before and after an edit, for other packages' tests: the page draws an
// edit before app.edit answers, and its tests hold it to the same result.
import type { App, AppOp } from "@dipper/contracts";
import { appIn, formatted } from "./drafts/replay.ts";
import { applyOp } from "./ops/apply.ts";

export function editedApp(yaml: string, op?: AppOp): App {
  const file = formatted(yaml);
  const app = appIn(op === undefined ? file : applyOp(file, op, "sunday"), "sunday");
  if (app === undefined) {
    throw new Error("The app has problems.");
  }
  return app;
}
