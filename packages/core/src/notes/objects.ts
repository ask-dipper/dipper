import { createHash } from "node:crypto";
import { cardText, friendlyName } from "./card-text.ts";
import { subjects, usesInput } from "../skills/delivered.ts";
import { renderDbt, renderCubes } from "../skills/reference.ts";
import { repoText } from "../repo/files.ts";
import { builds } from "../guide/pages.ts";
import { meetsRequirements } from "./restrictions.ts";
import { memberHomes } from "./model.ts";
import {
  datasetMembers,
  upstreamsOf,
  isDerived,
  walkDriverNodes,
  type App,
  type Component,
} from "@dipper/contracts";
import { hasRole } from "../access/access.ts";
import { visibleApps } from "../apps/files.ts";
import { canEdit } from "../apps/permissions.ts";
import { placedComponents } from "../apps/tree.ts";
import { appIn, replay } from "../apps/drafts/replay.ts";
import type { Context } from "../command.ts";
import { personOf } from "../access/person.ts";
import { visibleHubs } from "../hubs/files.ts";
import { readableQuestions, questionTitle } from "../discover/question-gallery.ts";
import { audienceFor } from "../discover/audience.ts";
import { personal } from "../discover/share-schema.ts";
import { myCollections } from "../discover/collection-store.ts";
import { skillDetails } from "../skills/inspect.ts";
import { connectors } from "./connectors.ts";
import type { FieldRef } from "./health-schema.ts";
import { pathOf } from "../web/view.ts";
import type { NoteObject } from "./object-schema.ts";

export interface ObjectEntry {
  readonly object: NoteObject;
  readonly fingerprint: string;
  readonly dependencies: readonly string[];
  readonly definition: string;
  readonly sources?: string[];
  readonly fields?: readonly FieldRef[];
}
export interface NoteContext extends Context {
  readonly objects: ReadonlyMap<string, ObjectEntry>;
}
function objectEntry(
  object: NoteObject,
  version: unknown,
  dependencies: string[] = [],
  definition = `${object.kind} · ${object.title}`,
): ObjectEntry {
  const fingerprint = createHash("sha256").update(JSON.stringify(version)).digest("hex");
  return { object, fingerprint, dependencies, definition };
}

function uses(card: Component, id: string): string[] {
  if ("compare" in card && card.compare.dataset !== undefined) {
    return [
      ...new Set([card.dataset, card.compare.dataset].map((name) => `dataset:${id}:${name}`)),
    ];
  }
  if ("dataset" in card) {
    return [`dataset:${id}:${card.dataset}`];
  }
  if (card.type !== "driver_tree") {
    return [];
  }
  return [
    ...new Set(walkDriverNodes(card.root).map(({ node }) => `dataset:${id}:${node.dataset}`)),
  ];
}
function spreadsheet(
  object: NoteObject,
  app: App,
  workbook: NonNullable<App["workbook"]>,
): ObjectEntry {
  const dependencies = new Set<string>();
  for (const tab of workbook.sheets) {
    if (tab.kind === "output") {
      dependencies.add(`app:${tab.source.app}`);
    }
    if (tab.kind === "warehouse") {
      for (const name of datasetMembers(tab.source.dataset)) {
        dependencies.add(`metric:${name}`);
      }
    }
  }
  const tabs = workbook.sheets.length === 1 ? "one tab" : `${String(workbook.sheets.length)} tabs`;
  return objectEntry(
    object,
    app,
    [...dependencies],
    app.description ?? `${object.title} is a spreadsheet with ${tabs}.`,
  );
}

function dashboard(ctx: Context, app: App, metrics: ReadonlyMap<string, string>): ObjectEntry[] {
  const parent = `app:${app.id}`;
  const { archived, ...definition } = app;
  if (archived !== undefined) {
    return [];
  }
  const access = {
    canEdit: canEdit(app, ctx.person),
    path: pathOf({ page: "app", app: app.id }),
    audience:
      app.access?.visibility === "workspace"
        ? "Workspace"
        : ["Owner and admins", ...(app.access?.groups ?? [])].join(" · "),
  };
  const object = { id: parent, kind: "App", title: app.title, ...access };
  if (definition.workbook) {
    return [spreadsheet(object, definition, definition.workbook)];
  }
  const common = { parent, ...access };
  const items = components(ctx, app, metrics, common);
  const datasets = Object.entries(app.datasets ?? {}).map(([name, data]) =>
    objectEntry(
      {
        id: `dataset:${app.id}:${name}`,
        kind: "Dataset",
        title: friendlyName(name),
        ...common,
      },
      [data, app.title],
      isDerived(data)
        ? upstreamsOf(app.datasets ?? {}, name).map((key) => `dataset:${app.id}:${key}`)
        : [...new Set(datasetMembers(data))].map((member) => `metric:${member}`),
      isDerived(data)
        ? `Combines datasets in ${app.title}.`
        : `Reads ${String(data.measures?.length ?? 0)} measures for ${app.title}.${data.timeDimension?.granularity === undefined ? "" : ` Grouped by ${data.timeDimension.granularity}.`}`,
    ),
  );
  return [
    objectEntry(
      object,
      definition,
      items.map((item) => item.object.id),
      app.description ??
        `${app.title} brings together ${String(items.length)} components and ${String(datasets.length)} datasets.`,
    ),
    ...items,
    ...datasets,
  ];
}

async function visibleDashboards(ctx: Context): Promise<App[]> {
  const published = await visibleApps(ctx);
  const all = [...published];
  if (!ctx.drafts || !hasRole(ctx.person, "editor")) {
    return all;
  }
  for (const draft of await ctx.drafts.list()) {
    if (draft.base.hash !== null || published.some((app) => app.id === draft.app)) {
      continue;
    }
    const app = appIn(replay(draft.base.text, draft.entries, ctx.weekStart), ctx.weekStart);
    if (app && canEdit(app, ctx.person)) {
      all.push(app);
    }
  }
  return all;
}
function questionEntries(ctx: Context) {
  return readableQuestions(ctx).map((row) =>
    objectEntry(
      {
        id: row.id,
        title: questionTitle(row.text),
        kind: "Question",
        private: personal(row.audience),
        canEdit: personOf(ctx) === row.owner,
        audience: audienceFor(ctx, row),
        path: `${pathOf({ page: "discover" })}?item=${encodeURIComponent(row.id)}`,
      },
      row,
      row.requires.map((name) => `metric:${name}`),
      row.text,
    ),
  );
}
async function automationEntries(ctx: Context): Promise<ObjectEntry[]> {
  const owner = personOf(ctx);
  const [alerts, routines] = await Promise.all([
    ctx.alerts?.list(owner) ?? [],
    ctx.routines?.list({ owner }) ?? [],
  ]);
  const mine = { audience: "Only you", canEdit: true, private: true };
  return [
    ...myCollections(ctx).map((row) =>
      objectEntry(
        {
          ...mine,
          id: row.id,
          title: row.template.title,
          kind: "Collection",
          path: `${pathOf({ page: "discover" })}?${new URLSearchParams({
            view: "library",
            item: row.id,
          }).toString()}`,
        },
        row.version,
        row.choices.flatMap((c) => (c.app === undefined ? [] : [`app:${c.app}`])),
        row.template.description,
      ),
    ),
    ...alerts.map((alert) =>
      objectEntry(
        {
          ...mine,
          id: `alert:${alert.id}`,
          title: alert.name,
          kind: "Alert",
          path: pathOf({ page: "alerts", alert: alert.id }),
        },
        alert.updatedAt,
        [],
        `Checks ${alert.name} on schedule ${alert.schedule}.`,
      ),
    ),
    ...routines.map((r) =>
      objectEntry(
        { ...mine, id: `routine:${r.id}`, title: r.name, kind: "Routine" },
        r.updatedAt,
        r.skill === null ? [] : [`skill:${r.skill}`],
        r.prompt ?? `Runs ${r.skill ?? r.name} on ${r.schedule ?? r.runAt ?? "request"}.`,
      ),
    ),
  ];
}
async function sharedEntries(ctx: Context): Promise<ObjectEntry[]> {
  const [hubs, skills] = await Promise.all([visibleHubs(ctx), skillDetails(ctx)]);
  return [
    ...hubs.map(({ hub, apps }) =>
      objectEntry(
        {
          id: `hub:${hub.id}`,
          kind: "Hub",
          title: hub.title,
          audience: "People who can open the hub",
          canEdit: hasRole(ctx.person, "editor"),
          path: pathOf({ page: "hub", hub: hub.id }),
        },
        hub,
        apps.map((id) => `app:${id}`),
        `Groups ${String(apps.length)} apps with shared filters.`,
      ),
    ),
    ...skills
      .filter((skill) => skill.hasAccess)
      .map((skill) =>
        objectEntry(
          {
            id: `skill:${skill.name}`,
            kind: "Skill",
            title: skill.title,
            audience: skill.audience,
            canEdit: skill.canEdit,
            private: skill.sharing !== undefined && personal(skill.sharing),
          },
          [skill.title, skill.description, skill.instructions, skill.inputs],
          [],
          skill.description,
        ),
      ),
  ];
}
async function connectorEntries(ctx: Context): Promise<ObjectEntry[]> {
  const installed = await connectors(ctx);
  return installed.map(({ id, title, version, fields, sources, active }) => ({
    ...objectEntry(
      {
        id,
        title,
        kind: "Connector",
        audience: "Workspace",
        canEdit: ctx.person.role === "developer",
        path: `${pathOf({ page: "discover" })}?item=${encodeURIComponent(id)}`,
      },
      version,
      [],
      `${title} has ${String(active)} of ${String(sources.length)} sources enabled.`,
    ),
    sources,
    ...(ctx.person.role === "developer" ? { fields } : {}),
  }));
}

async function subjectEntries(ctx: Context, tools: ObjectEntry[]): Promise<ObjectEntry[]> {
  const models = await subjects(ctx.repoDir);
  return Promise.all(
    models.map(async (model) => {
      const { id, title, installed, reference } = model;
      const files = [
        ...renderDbt(reference, { staging: "ref", sql: "duckdb" }),
        ...renderCubes(reference, "marts"),
      ];
      const local = await Promise.all(files.map(async (f) => repoText(ctx.repoDir, f.path)));
      const inputs = tools
        .filter((tool) => tool.sources?.some((name) => usesInput(model, name, [])) === true)
        .map((tool) => tool.object.id);
      return objectEntry(
        {
          id,
          title,
          kind: "Data model",
          audience: "Workspace",
          canEdit: builds(ctx.person),
          path: `${pathOf({ page: "discover" })}?item=${encodeURIComponent(id)}`,
        },
        [files, local],
        inputs,
        `${title} · ${installed ? "Installed in this workspace" : "Standard definitions for setup"}`,
      );
    }),
  );
}

/** Resolve through each domain on this call. Neither a past link nor a stored note grants access. */
export async function noteContext(ctx: Context, withModel = false): Promise<NoteContext> {
  const [apps, automation, shared, installed] = await Promise.all([
    visibleDashboards(ctx),
    automationEntries(ctx),
    sharedEntries(ctx),
    connectorEntries(ctx),
  ]);
  const entries = [
    ...automation,
    ...shared,
    ...installed,
    ...(await subjectEntries(ctx, installed)),
    ...questionEntries(ctx),
  ];
  const connectorOf = new Map<string, string>();
  for (const entry of entries) {
    for (const source of entry.sources ?? []) {
      connectorOf.set(source, entry.object.id);
    }
  }
  const members = await memberHomes(ctx, withModel, connectorOf);
  const metrics = new Map(members.map((m) => [m.object.id, m.object.title]));
  entries.push(...(await conversationEntries(ctx)));
  entries.unshift(...apps.flatMap((app) => dashboard(ctx, app, metrics)));
  entries.push(
    ...members.map((m) => objectEntry(m.object, m.version, m.dependencies, m.definition)),
  );
  return { ...ctx, objects: new Map(entries.map((entry) => [entry.object.id, entry])) };
}

export async function conversationEntries(
  ctx: Context,
  ids?: ReadonlySet<string>,
): Promise<ObjectEntry[]> {
  const entries: ObjectEntry[] = [];
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: ctx.timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  for (const { id, createdAt } of (await ctx.conversations?.()) ?? []) {
    const home = `conversation:${id}`;
    if (ids && !ids.has(home)) {
      continue;
    }
    entries.push(
      objectEntry(
        {
          id: home,
          title: `Chat · ${format.format(new Date(createdAt))}`,
          kind: "Conversation",
          audience: "Only you",
          canEdit: true,
          private: true,
        },
        id,
      ),
    );
  }
  return entries;
}

function components(
  ctx: Context,
  app: App,
  metrics: ReadonlyMap<string, string>,
  common: Pick<NoteObject, "parent" | "canEdit" | "path" | "audience">,
) {
  const items = placedComponents(app)
    .filter(({ component }) => meetsRequirements(ctx.person, component.requires))
    .map(({ component }) => {
      const { title, definition: caption } = cardText(app, component, metrics);
      return objectEntry(
        {
          id: `component:${app.id}:${component.id}`,
          kind: "Component",
          title,
          ...common,
          audience:
            component.requires !== undefined && component.requires.length > 0
              ? `${common.audience} · Requires ${component.requires.join(", ")}`
              : common.audience,
        },
        [component, app.title],
        uses(component, app.id),
        caption,
      );
    });
  return items;
}
