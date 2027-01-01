// app.edit's component.copy: Dipper works it out into the ordinary ops a draft keeps, so the CLI,
// the chat, and the page all make the same copy from one short request.
import type { App, AppEditOp, AppOp, Component, CopyComponent } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { openApp } from "../files.ts";
import { mustReadCode } from "../permissions.ts";
import { placedComponents } from "../tree.ts";
import { requireDashboard } from "../workbook.ts";
import { isCopyableComponent, planComponentCopy } from "./copy-component.ts";

/** Whether the op is a copy, which a draft never holds. */
export const isCopy = (op: AppEditOp | AppOp): op is CopyComponent => op.op === "component.copy";

/** Reads each app the ops copy from. One the person can't see answers not_found, as everywhere. */
export async function copySources(
  context: Context,
  ops: readonly (AppEditOp | AppOp)[],
): Promise<ReadonlyMap<string, App>> {
  const apps = new Map<string, App>();
  for (const { from } of ops.filter(isCopy)) {
    if (!apps.has(from)) {
      const app = await openApp(context, from);
      requireDashboard(app);
      mustReadCode(app, context.person);
      apps.set(from, app);
    }
  }
  return apps;
}

function sourceComponent(op: CopyComponent, source: App): Component {
  const found = placedComponents(source).find(({ component }) => component.id === op.component);
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `The app ${op.from} has no component ${op.component}. app.get lists its components.`,
    );
  }
  if (!isCopyableComponent(found.component)) {
    throw new CommandError(
      "invalid_input",
      `${op.component} can't be copied. Only charts, tables, maps and KPIs that show data can. Add a note, section, summary or driver tree with component.add instead.`,
    );
  }
  return found.component;
}

/** The size the component has in its own app, or none for one filling a page. */
function sizeOf(component: Component): { w: number; h: number } | undefined {
  return "at" in component ? { w: component.at.w, h: component.at.h } : undefined;
}

/** The ordinary ops a copy makes in the app as it now is. Throws when it can't be made there. */
export function copyOps(app: App, op: CopyComponent, apps: ReadonlyMap<string, App>): AppOp[] {
  const source = apps.get(op.from);
  if (source === undefined) {
    throw new CommandError("not_found", `There is no app ${op.from}.`);
  }
  const original = sourceComponent(op, source);
  const { ops, component } = planComponentCopy({
    targetApp: app,
    sourceApp: source,
    component: original,
    id: op.id,
  });
  const at = { ...sizeOf(original), ...op.at };
  return [
    ...ops,
    { op: "component.add", component, ...(Object.keys(at).length === 0 ? {} : { at }) },
  ];
}
