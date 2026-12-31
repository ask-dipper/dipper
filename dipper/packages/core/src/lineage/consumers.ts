// Resolves visible downstream consumers (Apps, Routines, and Home) that read cubes the caller's
// groups can query, respecting per-app visibility, private routines, and personal Home choices.
import { membersRead } from "@dipper/contracts";
import { currentHome } from "../home/initial.ts";
import type { HomeLayout } from "../home/layout.ts";
import { numbers } from "../home/references.ts";
import { widgetComponents, widgetDatasets } from "../home/widgets.ts";
import { nextRun, readableCron } from "../schedule/cron.ts";
import { MINUTE_MS } from "../schedule/local-time.ts";
import { scheduleInWords } from "../schedule/words.ts";
import { visibleAppFiles, type VisibleAppFile } from "../apps/files.ts";
import type { Context } from "../command.ts";
import { personKey } from "../access/person.ts";
import type { Meta } from "../cube/client.ts";
import {
  allMembersOf,
  cubesByName,
  membersOf,
  type Located,
  type ModelMember,
} from "../model/model.ts";
import { cubeRefs, textUses, type Refs } from "../model/refs.ts";
import type { StoredRoutine } from "../routines/schema.ts";
import type { RoutineCheck } from "../routines/checks/schema.ts";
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
  readonly usedIn: (text: string) => boolean;
}

function targetsOf(meta: Meta, located: readonly Located[]): readonly Target[] {
  const byName = cubesByName(located);
  function refsFor(cube: Meta["cubes"][number]): Refs {
    const modelCube = byName.get(cube.name);
    const members =
      modelCube === undefined
        ? metaMembers(cube)
        : (allMembersOf(byName, modelCube) ?? membersOf(modelCube));
    return cubeRefs({ cube: cube.name, members });
  }
  return meta.cubes.map((cube) => {
    // Only a dotted name can match. Build the member pattern on the first possible hit.
    const prefix = `${cube.name}.`;
    let refs: Refs | undefined;
    return {
      cube: cube.name,
      usedIn: (text: string) => text.includes(prefix) && textUses(text, (refs ??= refsFor(cube))),
    };
  });
}

function edgeOf(cube: string, consumerId: string): LineageEdge {
  const from = `cube:${cube}`;
  return { id: `${from}->${consumerId}`, from, to: consumerId, origin: "consumer" };
}

function appConsumers(files: readonly VisibleAppFile[], targets: readonly Target[]): ConsumerGraph {
  const nodes: LineageNode[] = [];
  const edges: LineageEdge[] = [];
  for (const { app, text } of files) {
    const matched = targets.filter(({ usedIn }) => usedIn(text));
    if (matched.length === 0) {
      continue;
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
  }

  return { nodes, edges };
}

/** The shortest time between a routine's next few runs, in minutes. None while it is paused. */
function runsEvery(
  { schedule, state }: StoredRoutine,
  { timezone, now }: Context,
): Pick<LineageNode, "runsEvery"> {
  const cron = schedule === null || state === "paused" ? undefined : readableCron(schedule);
  if (cron === undefined) {
    return {};
  }
  const gaps: number[] = [];
  let last = nextRun(cron, { timezone }, now());
  while (last !== undefined && gaps.length < 12) {
    const next = nextRun(cron, { timezone }, last);
    if (next !== undefined) {
      gaps.push((next.getTime() - last.getTime()) / MINUTE_MS);
    }
    last = next;
  }
  return gaps.length === 0 ? {} : { runsEvery: Math.min(...gaps) };
}

/** The cubes a routine's check reads. */
function checkedIn(
  { query, data, sql }: RoutineCheck,
  targets: readonly Target[],
): readonly Target[] {
  const queryText = JSON.stringify(query ?? data);
  // A flat SQL name like orders_count can only refer to a member the query already names.
  return targets.filter(({ usedIn }) => usedIn(queryText) || usedIn(sql));
}

const withCheck = ({ check, ...routine }: StoredRoutine) => (check ? [{ ...routine, check }] : []);

async function routineConsumers(
  context: Context,
  targets: readonly Target[],
): Promise<ConsumerGraph> {
  const routines =
    (await context.routines?.list(
      context.person.admin ? {} : { owner: personKey(context.person.email) },
    )) ?? [];
  const nodes: LineageNode[] = [];
  const edges: LineageEdge[] = [];

  for (const routine of routines.flatMap(withCheck)) {
    const { id: name, name: title, schedule, state, check } = routine;
    const matched = checkedIn(check, targets);
    if (matched.length === 0) {
      continue;
    }
    const id = `consumer:routine:${name}`;
    const about = check.note ?? scheduleInWords(schedule ?? "");
    nodes.push({
      ...{ id, name, title, layer: "consumer", group: "Routines" },
      description: state === "paused" ? `Paused · ${about}` : about,
      href: pathOf({ page: "routines", routine: name }),
      consumerKind: "routine",
      ...runsEvery(routine, context),
    });
    for (const target of matched) {
      edges.push(edgeOf(target.cube, id));
    }
  }

  return { nodes, edges };
}

function homeConsumer(
  { items }: HomeLayout,
  files: readonly VisibleAppFile[],
  visibleCubes: ReadonlySet<string>,
): ConsumerGraph {
  const apps = new Map(files.map(({ app }) => [app.id, app]));
  const tiles = items.filter((item) => item.kind === "component");
  const reads = tiles.flatMap((tile) => {
    const app = apps.get(tile.app);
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

/** Collects visible Apps, Routines, and Home consumers connected to cubes the caller sees. */
export async function buildConsumers(
  context: Context,
  meta: Meta,
  located: readonly Located[],
): Promise<ConsumerGraph> {
  const targets = targetsOf(meta, located);
  const visible = new Set(meta.cubes.map(({ name }) => name));
  const [files, routines, desktop] = await Promise.all([
    visibleAppFiles(context),
    routineConsumers(context, targets),
    currentHome(context),
  ]);
  const apps = appConsumers(files, targets);
  const home = homeConsumer(desktop.data.layout, files, visible);
  return {
    nodes: [...apps.nodes, ...routines.nodes, ...home.nodes],
    edges: [...apps.edges, ...routines.edges, ...home.edges],
  };
}
