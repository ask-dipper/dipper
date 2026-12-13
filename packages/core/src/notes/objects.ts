import { createHash } from "node:crypto";
import { walkDriverNodes, type App, type Component } from "@dipper/contracts";
import { hasRole } from "../access/access.ts";
import { visibleApps } from "../apps/files.ts";
import { canEdit } from "../apps/permissions.ts";
import { placedComponents } from "../apps/tree.ts";
import { appIn, replay } from "../apps/drafts/replay.ts";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { visibleHubs } from "../hubs/files.ts";
import { myCollections } from "../discover/collection-store.ts";
import { skillsFor } from "../skills/repo.ts";
import { connectors } from "./connectors.ts";
import type { FieldRef } from "./health-schema.ts";
import { pathOf } from "../web/view.ts";
import type { NoteObject } from "./object-schema.ts";

export interface ObjectEntry {
  readonly object: NoteObject;
  readonly fingerprint: string;
  readonly dependencies: readonly string[];
  readonly fields?: readonly FieldRef[];
}
export interface NoteContext extends Context {
  readonly objects: ReadonlyMap<string, ObjectEntry>;
}
export function objectEntry(
  object: NoteObject,
  version: unknown,
  dependencies: string[] = [],
): ObjectEntry {
  const fingerprint = createHash("sha256").update(JSON.stringify(version)).digest("hex");
  return { object, fingerprint, dependencies };
}

function uses(card: Component, id: string): string[] {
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
function dashboard(ctx: Context, app: App): ObjectEntry[] {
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
  const common = { parent, ...access };
  const items = placedComponents(app).map(({ component }) =>
    objectEntry(
      {
        id: `component:${app.id}:${component.id}`,
        kind: "Component",
        title: component.title ?? component.id,
        ...common,
      },
      [component, app.title],
      uses(component, app.id),
    ),
  );
  const datasets = Object.entries(app.datasets ?? {}).map(([name, data]) =>
    objectEntry(
      {
        id: `dataset:${app.id}:${name}`,
        kind: "Dataset",
        title: name,
        ...common,
      },
      [data, app.title],
    ),
  );
  return [
    objectEntry(
      { id: parent, kind: "App", title: app.title, ...access },
      definition,
      items.map((item) => item.object.id),
    ),
    ...items,
    ...datasets,
  ];
}

async function appEntries(ctx: Context): Promise<ObjectEntry[]> {
  const published = await visibleApps(ctx);
  const all = published.flatMap((app) => dashboard(ctx, app));
  if (!ctx.drafts || !hasRole(ctx.person, "editor")) {
    return all;
  }
  for (const draft of await ctx.drafts.list()) {
    if (draft.base.hash !== null || published.some((app) => app.id === draft.app)) {
      continue;
    }
    const app = appIn(replay(draft.base.text, draft.entries, ctx.weekStart), ctx.weekStart);
    if (app && canEdit(app, ctx.person)) {
      all.push(...dashboard(ctx, app));
    }
  }
  return all;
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
      ),
    ),
    ...routines.map((r) =>
      objectEntry(
        { ...mine, id: `routine:${r.id}`, title: r.name, kind: "Routine" },
        r.updatedAt,
        r.skill === null ? [] : [`skill:${r.skill}`],
      ),
    ),
  ];
}
async function sharedEntries(ctx: Context): Promise<ObjectEntry[]> {
  const [hubs, skills] = await Promise.all([visibleHubs(ctx), skillsFor(ctx)]);
  return [
    ...hubs.map(({hub,apps}) =>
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
      ),
    ),
    ...skills.map((skill) =>
      objectEntry(
        {
          id: `skill:${skill.name}`,
          kind: "Skill",
          title: skill.name,
          audience: skill.groups?.join(", ") ?? skill.audience ?? "Workspace",
          canEdit: skill.kind === "client" && (ctx.person.admin || ctx.person.role === "developer"),
        },
        skill.text,
      ),
    ),
  ];
}
async function connectorEntries(ctx: Context): Promise<ObjectEntry[]> {
  const installed = await connectors(ctx);
  return installed.map(({ id, title, version, fields }) => ({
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
    ),
    ...(ctx.person.role === "developer" ? { fields } : {}),
  }));
}

/** Resolve through each domain on this call. Neither a past link nor a stored note grants access. */
export async function noteContext(ctx: Context): Promise<NoteContext> {
  const groups = await Promise.all([
    appEntries(ctx),
    automationEntries(ctx),
    sharedEntries(ctx),
    connectorEntries(ctx),
  ]);
  return { ...ctx, objects: new Map(groups.flat().map((entry) => [entry.object.id, entry])) };
}
