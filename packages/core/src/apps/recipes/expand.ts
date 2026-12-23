// app.edit's recipes: ops that Dipper works out into the ordinary ops a draft keeps, so the CLI,
// the chat, and the page all make the same change from one short request
// (concept/documents.md#adding-data).
import {
  METRIC_SLOT,
  type App,
  type AppEditOp,
  type AppOp,
  type AppRecipe,
  type Component,
  type CopyComponent,
  type DocumentBlock,
  type InsertDocumentMetric,
} from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { visibleMeta } from "../../cube/request.ts";
import { CommandError } from "../../errors.ts";
import { metricDescriptions } from "../../metrics/list.ts";
import { openApp } from "../files.ts";
import { placedComponents } from "../tree.ts";
import { requireDashboard } from "../workbook.ts";
import { isCopyableComponent, planComponentCopy } from "./copy-component.ts";
import { planInlineMetric } from "./insert-metric.ts";
import { nextBlockId } from "./names.ts";

/** Whether the op is a recipe, which a draft never holds. */
export const isRecipe = (op: AppEditOp): op is AppRecipe =>
  op.op === "component.copy" || op.op === "document.metric.insert";

type Metrics = ReturnType<typeof metricDescriptions>;

/** What the recipes read outside the app being edited, as the person may see it. */
interface RecipeSources {
  readonly apps: ReadonlyMap<string, App>;
  readonly metrics: Metrics;
}

/**
 * Reads each app a recipe copies from and each metric one inserts. An app the person can't see
 * and a metric their groups can't query answer not_found, as they do everywhere.
 */
export async function recipeSources(
  context: Context,
  ops: readonly AppEditOp[],
): Promise<RecipeSources> {
  const recipes = ops.filter(isRecipe);
  const apps = new Map<string, App>();
  for (const op of recipes) {
    if (op.op === "component.copy" && !apps.has(op.from)) {
      const app = await openApp(context, op.from);
      requireDashboard(app);
      apps.set(op.from, app);
    }
  }
  const names = recipes.flatMap((op) => (op.op === "document.metric.insert" ? [op.metric] : []));
  const metrics =
    names.length === 0 ? [] : metricDescriptions(await visibleMeta(context), [...new Set(names)]);
  return { apps, metrics };
}

/** The ordinary ops a recipe makes in the app as it now is. Throws when it can't be made there. */
export function recipeOps(app: App, op: AppRecipe, sources: RecipeSources): AppOp[] {
  return op.op === "component.copy"
    ? copyOps(app, op, sources.apps)
    : metricOps(app, op, sources.metrics);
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

/** The size the component has in its own app, or none for one in a document or filling a page. */
function sizeOf(component: Component): { w: number; h: number } | undefined {
  return "at" in component ? { w: component.at.w, h: component.at.h } : undefined;
}

function copyOps(app: App, op: CopyComponent, apps: ReadonlyMap<string, App>): AppOp[] {
  const source = apps.get(op.from);
  if (source === undefined) {
    throw new CommandError("not_found", `There is no app ${op.from}.`);
  }
  const component = sourceComponent(op, source);
  const plan = planComponentCopy({ targetApp: app, sourceApp: source, component, id: op.id });
  return [...plan.ops, placed(app, op, plan.component, sizeOf(component))];
}

function placed(
  app: App,
  op: CopyComponent,
  component: Component,
  size: { w: number; h: number } | undefined,
): AppOp {
  if (app.document === undefined) {
    if (op.block !== undefined || op.position !== undefined) {
      throw new CommandError(
        "invalid_input",
        "This app is a dashboard, so say where the copy goes with at. block and position are for documents.",
      );
    }
    const at = { ...size, ...op.at };
    return { op: "component.add", component, ...(Object.keys(at).length === 0 ? {} : { at }) };
  }
  if (op.at !== undefined) {
    throw new CommandError(
      "invalid_input",
      "This app is a document, so say where the copy goes with position. at is for dashboards.",
    );
  }
  const id = op.block ?? nextBlockId(app.document.blocks);
  return {
    op: "document.block.add",
    block: { id, type: "component", component },
    ...(op.position === undefined ? {} : { position: op.position }),
  };
}

function blockOf(app: App, id: string): DocumentBlock {
  if (app.document === undefined) {
    throw new CommandError("invalid_input", "This app isn't a document.");
  }
  const block = app.document.blocks.find((each) => each.id === id);
  if (block === undefined) {
    throw new CommandError("invalid_input", `There is no block ${id}.`);
  }
  return block;
}

/** The field a live value can go in, and the text it has now. */
function writingIn(block: DocumentBlock): { field: "text" | "aside"; text: string } {
  switch (block.type) {
    case "component":
      return { field: "aside", text: block.aside ?? "" };
    case "text":
    case "bullet":
    case "numbered":
      return { field: "text", text: block.text };
    case "heading":
    case "divider":
      throw new CommandError(
        "invalid_input",
        `Block ${block.id} is a ${block.type}, which shows no live values. Use a text, bullet or numbered block, or a component block for the text beside it.`,
      );
  }
}

const withSlot = (text: string): string =>
  text === "" || /\s$/u.test(text) ? `${text}${METRIC_SLOT}` : `${text} ${METRIC_SLOT}`;

function metricOps(app: App, op: InsertDocumentMetric, metrics: Metrics): AppOp[] {
  const { field, text: written } = writingIn(blockOf(app, op.block));
  const metric = metrics.find(({ name }) => name === op.metric);
  if (metric === undefined) {
    throw new CommandError(
      "not_found",
      `There is no metric ${op.metric} you can query. metric.list and discover give metrics' names.`,
    );
  }
  const text = op.text ?? withSlot(written);
  if (!text.includes(METRIC_SLOT)) {
    throw new CommandError(
      "invalid_input",
      `Put ${METRIC_SLOT} in text where the value of ${op.metric} goes.`,
    );
  }
  const { ops, token } = planInlineMetric(app, metric);
  const set = { [field]: text.replaceAll(METRIC_SLOT, token) };
  return [...ops, { op: "document.block.update", id: op.block, set }];
}
