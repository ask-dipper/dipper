// An app as a hand edit will leave it, so the page can draw the edit before the server answers
// (concept/apps.md#hand-edits). It covers what apply.ts does to components and callouts, on the
// app itself in place of its YAML, and shares placing.ts and sections.ts with it, so the two agree.
import {
  Callout,
  Component,
  floatUp,
  place,
  smallestSize,
  TRENDED_KPI,
  type App,
  type AppOp,
  type Block,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { blocksOf, placedComponents, withBlocks } from "../tree.ts";
import { newBlock, placedBy } from "./placing.ts";
import { standardSections } from "./sections.ts";

type Op<Name extends AppOp["op"]> = Extract<AppOp, { op: Name }>;

/** The app with its sections at their one height, as the page draws it and the ops place on it. */
export function withStandardSections(app: App): App {
  const { layout } = app;
  if (!Array.isArray(layout)) {
    return app;
  }
  const sections = new Set(layout.filter((c) => c.type === "section").map((c) => c.id));
  const blocks = blocksOf(layout);
  const fixed = standardSections(blocks, sections);
  return blocks === fixed ? app : { ...app, layout: withBlocks(layout, fixed) };
}

/** Each field set, and each set to null removed. */
function fieldsSet(from: object, set: Readonly<Record<string, unknown>>): unknown {
  return Object.fromEntries(
    Object.entries({ ...from, ...set }).filter(([, value]) => value !== null),
  );
}

/** The app's callouts, or no list at all once the last one goes. */
function withCallouts(app: App, callouts: Callout[]): App {
  const { callouts: _callouts, ...rest } = app;
  return callouts.length === 0 ? rest : { ...rest, callouts };
}

const withoutCalloutsOn = (app: App, component: string): App =>
  app.callouts === undefined
    ? app
    : withCallouts(
        app,
        app.callouts.filter(({ on }) => on !== component),
      );

function withComponent(app: App, next: Component): App {
  const swap = (each: Component): Component => (each.id === next.id ? next : each);
  if (app.document !== undefined) {
    const blocks = app.document.blocks.map((block) =>
      block.type === "component" ? { ...block, component: swap(block.component) } : block,
    );
    return { ...app, document: { ...app.document, blocks } };
  }
  const { layout } = app;
  return {
    ...app,
    layout: Array.isArray(layout) ? layout.map(swap) : { fill: swap(layout.fill) },
  };
}

/** The app with its components at these places, or the same app when they are there already. */
function withPlaces(app: App, blocks: readonly Block[]): App {
  if (!Array.isArray(app.layout)) {
    return app;
  }
  const layout = withBlocks(app.layout, blocks);
  return Value.Equal(layout, app.layout) ? app : { ...app, layout };
}

/** A KPI given a sparkline grows to the height a new one gets, as in apply.ts. */
function withRoomForSparkline(app: App, next: Component, op: Op<"component.update">): App {
  const gains =
    next.type === "kpi" &&
    Object.hasOwn(op.set, "sparkline") &&
    "sparkline" in next &&
    next.sparkline !== false;
  if (!gains || next.at === undefined || next.at.h >= TRENDED_KPI.h) {
    return app;
  }
  return withPlaces(
    app,
    place(blocksOf(app.layout), { id: next.id, ...next.at, h: TRENDED_KPI.h }),
  );
}

function updated(app: App, op: Op<"component.update">): App | undefined {
  const before = placedComponents(app).find(({ component }) => component.id === op.id)?.component;
  // A summary's words come from the server, which reads its new settings to write them.
  if (before === undefined || before.type === "dynamic_summary") {
    return undefined;
  }
  const next = fieldsSet(before, op.set);
  // The server says why it refuses what the app file can't hold.
  if (!Value.Check(Component, next)) {
    return undefined;
  }
  if (Value.Equal(next, before)) {
    return app;
  }
  const drawn = withRoomForSparkline(withComponent(app, next), next, op);
  return op.set["placeholder"] === null ? withoutCalloutsOn(drawn, op.id) : drawn;
}

function added(app: App, { component, at, fill }: Op<"component.add">): App | undefined {
  // The server writes a summary's words and builds a custom component's code once it has them.
  const waits = component.type === "dynamic_summary" || component.type === "custom";
  if (app.document !== undefined || !Array.isArray(app.layout) || fill === true || waits) {
    return undefined;
  }
  if (app.layout.some(({ id }) => id === component.id)) {
    return app;
  }
  const blocks = blocksOf(app.layout);
  const height = component.type === "section" ? { h: smallestSize("section").h } : {};
  const block = newBlock(blocks, component, { ...at, ...height });
  return withPlaces({ ...app, layout: [...app.layout, component] }, place(blocks, block));
}

function removed(app: App, id: string): App {
  if (!Array.isArray(app.layout) || !app.layout.some((component) => component.id === id)) {
    return app;
  }
  const layout = app.layout.filter((component) => component.id !== id);
  return withoutCalloutsOn(withPlaces({ ...app, layout }, floatUp(blocksOf(layout))), id);
}

function calloutChanged(
  app: App,
  op: Op<"callout.add" | "callout.update" | "callout.remove">,
): App | undefined {
  const callouts = app.callouts ?? [];
  if (op.op === "callout.add") {
    const taken = callouts.some(({ id }) => id === op.callout.id);
    return taken ? app : withCallouts(app, [...callouts, op.callout]);
  }
  const before = callouts.find(({ id }) => id === op.callout);
  if (before === undefined) {
    return app;
  }
  if (op.op === "callout.remove") {
    return withCallouts(
      app,
      callouts.filter((callout) => callout !== before),
    );
  }
  const next = fieldsSet(before, op.set);
  if (!Value.Check(Callout, next)) {
    return undefined;
  }
  return Value.Equal(next, before)
    ? app
    : withCallouts(
        app,
        callouts.map((callout) => (callout === before ? next : callout)),
      );
}

function changed(app: App, op: AppOp): App | undefined {
  if (op.op === "component.add") {
    return added(app, op);
  }
  if (op.op === "component.update") {
    return updated(app, op);
  }
  if (op.op === "component.remove") {
    return removed(app, op.id);
  }
  if (op.op === "layout.move" || op.op === "layout.resize") {
    return withPlaces(app, placedBy(blocksOf(app.layout), op) ?? []);
  }
  return op.op === "callout.add" || op.op === "callout.update" || op.op === "callout.remove"
    ? calloutChanged(app, op)
    : undefined;
}

/**
 * The app as the op leaves it: the same app when the op changes nothing, and undefined when only
 * the server can say. Over an app that already has the change it changes nothing, so the page can
 * draw it until the server's answer has come.
 */
export function previewOp(app: App, op: AppOp): App | undefined {
  // The ops place components among sections at their one height, whatever the file says.
  const drawn = withStandardSections(app);
  const next = changed(drawn, op);
  return next === drawn ? app : next;
}
