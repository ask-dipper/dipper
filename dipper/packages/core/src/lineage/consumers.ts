// Resolves visible downstream consumers (Apps, Alerts, and Home) that read cubes the caller's
// groups can query, respecting per-app visibility, private alerts, and personal Home choices.
import { membersRead } from "@dipper/contracts";
import { currentHome } from "../home/initial.ts";
import { numbers } from "../home/references.ts";
import { widgetComponents, widgetDatasets } from "../home/widgets.ts";
import { scheduleInWords } from "../schedule/words.ts";
import { appFile, visibleApps } from "../apps/files.ts";
import type { Context } from "../command.ts";
import { personKey } from "../access/person.ts";
import type { Meta } from "../cube/client.ts";
import { membersOf, type Located, type ModelMember } from "../model/model.ts";
import { allMembersOf, cubeRefs, sqlUses, textUses, type Refs } from "../model/refs.ts";
import { repoText } from "../repo/files.ts";
import { pathOf } from "../web/view.ts";
import type { LineageEdge, LineageNode } from "./schema.ts";

export interface ConsumerGraph {
  readonly nodes: readonly LineageNode[];
  readonly edges: readonly LineageEdge[];
}

function metaMembers(cube: Meta["cubes"][number]): ModelMember[] {
  const prefix = `${cube.name}.`;
  const strip = (name: string): string =>
    name.startsWith(prefix) ? name.slice(prefix.length) : name;
  return [
    ...cube.measures.map((m) => ({ name: strip(m.name), type: m.type })),
    ...cube.dimensions.map((d) => ({
      name: strip(d.name),
      type: d.type,
      ...(d.granularities === undefined ? {} : { granularities: d.granularities }),
    })),
    ...(cube.segments ?? []).map((s) => ({ name: strip(s.name) })),
  ];
}

/** A cube a consumer may read, and how its members are found. */
interface Target {
  readonly cube: string;
  readonly refs: Refs;
}

function targetsOf(meta: Meta, located: readonly Located[]): readonly Target[] {
  const byName = new Map(located.map((each) => [each.cube.name, each.cube]));
  return meta.cubes.map((cube) => {
    const modelCube = byName.get(cube.name);
    const members =
      modelCube === undefined
        ? metaMembers(cube)
        : (allMembersOf(located, modelCube) ?? membersOf(modelCube));
    return { cube: cube.name, refs: cubeRefs({ cube: cube.name, members }) };
  });
}

function edgeOf(cube: string, consumerId: string): LineageEdge {
  const from = `cube:${cube}`;
  return { id: `${from}->${consumerId}`, from, to: consumerId, origin: "consumer" };
}

async function appConsumers(context: Context, targets: readonly Target[]): Promise<ConsumerGraph> {
  const apps = (await visibleApps(context)).filter((app) => app.archived === undefined);
  const nodes: LineageNode[] = [];
  const edges: LineageEdge[] = [];

  await Promise.all(
    apps.map(async (app) => {
      const yaml = (await repoText(context.repoDir, appFile(app.id))) ?? "";
      const matched = targets.filter(({ refs }) => textUses(yaml, refs));
      if (matched.length === 0) {
        return;
      }
      const id = `consumer:app:${app.id}`;
      nodes.push({
        id,
        name: app.id,
        title: app.title,
        layer: "consumer",
        group: "Apps",
        ...(app.description === undefined ? {} : { description: app.description }),
        href: pathOf({ page: "app", app: app.id }),
        consumerKind: "app",
      });
      for (const target of matched) {
        edges.push(edgeOf(target.cube, id));
      }
    }),
  );

  return { nodes, edges };
}

async function alertConsumers(
  context: Context,
  targets: readonly Target[],
): Promise<ConsumerGraph> {
  if (context.alerts === undefined) {
    return { nodes: [], edges: [] };
  }
  const alerts = await context.alerts.list(
    context.person.admin ? undefined : personKey(context.person.email),
  );
  const nodes: LineageNode[] = [];
  const edges: LineageEdge[] = [];

  for (const alert of alerts) {
    const queryText = JSON.stringify(alert.query);
    const matched = targets.filter(
      ({ refs }) => textUses(queryText, refs) || sqlUses(alert.sql, refs, { source: queryText }),
    );
    if (matched.length === 0) {
      continue;
    }
    const id = `consumer:alert:${alert.id}`;
    const note = alert.note ?? undefined;
    const schedule = scheduleInWords(alert.schedule);
    const description =
      alert.state === "paused" ? `Paused · ${note ?? schedule}` : (note ?? schedule);

    nodes.push({
      id,
      name: alert.id,
      title: alert.name,
      layer: "consumer",
      group: "Alerts",
      description,
      href: pathOf({ page: "alerts", alert: alert.id }),
      consumerKind: "alert",
    });
    for (const target of matched) {
      edges.push(edgeOf(target.cube, id));
    }
  }

  return { nodes, edges };
}

async function homeConsumer(
  context: Context,
  visibleCubes: ReadonlySet<string>,
): Promise<ConsumerGraph> {
  const {
    data: {
      layout: { items },
    },
  } = await currentHome(context);
  const tiles = items.filter((item) => item.kind === "component");
  const apps = await visibleApps(context, new Set(tiles.map((tile) => tile.app)));
  const reads = tiles.flatMap((tile) => {
    const app = apps.find((each) => each.id === tile.app && each.archived === undefined);
    if (app === undefined) {
      return [];
    }
    const component = widgetComponents(app).find((each) => each.id === tile.component);
    if (component === undefined) {
      return [];
    }
    return widgetDatasets(component).flatMap((name) => membersRead(app.datasets ?? {}, name));
  });
  const metrics = [...numbers(items), ...reads];
  const cubes = [
    ...new Set(
      metrics
        .map((metric) => metric.split(".", 1)[0] ?? "")
        .filter((cube) => visibleCubes.has(cube)),
    ),
  ];
  if (cubes.length === 0) {
    return { nodes: [], edges: [] };
  }
  const id = "consumer:home";
  return {
    nodes: [
      {
        id,
        name: "home",
        title: "Home",
        layer: "consumer",
        group: "Home",
        description: "Numbers and app widgets on your Home page.",
        href: pathOf({ page: "home" }),
        consumerKind: "home",
      },
    ],
    edges: cubes.map((cube) => edgeOf(cube, id)),
  };
}

/** Collects visible Apps, Alerts, and Home consumers connected to cubes the caller sees. */
export async function buildConsumers(
  context: Context,
  meta: Meta,
  located: readonly Located[],
): Promise<ConsumerGraph> {
  const targets = targetsOf(meta, located);
  const visible = new Set(meta.cubes.map(({ name }) => name));
  const [apps, alerts, home] = await Promise.all([
    appConsumers(context, targets),
    alertConsumers(context, targets),
    homeConsumer(context, visible),
  ]);
  return {
    nodes: [...apps.nodes, ...alerts.nodes, ...home.nodes],
    edges: [...apps.edges, ...alerts.edges, ...home.edges],
  };
}
