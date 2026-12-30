// What a refresh rule does to everything after its model: whose data would come less often, who
// would read one load at two ages, and what stays as it is. It covers only the items the caller
// sees, and says nothing of any others.
import type { Paces, Reach, Reaches } from "./refresh-pace.ts";
import { loadsBehind, pathsFrom, reachesOf } from "./refresh-pace.ts";
import type {
  RefreshEffect,
  RefreshFinding,
  RefreshPreview,
  RefreshRule,
} from "./refresh-schema.ts";
import { named, paceWords } from "./refresh-words.ts";
import type { LineageGraph, LineageNode } from "./schema.ts";

export interface Compared {
  readonly graph: Pick<LineageGraph, "nodes" | "edges">;
  readonly model: LineageNode;
  /** What people call each load. */
  readonly titles: ReadonlyMap<string, string>;
  readonly before: Paces;
  readonly after: Paces;
}

interface Change {
  readonly load: string;
  readonly before: Reach;
  readonly after: Reach;
}

const NONE: Reach = { fastest: undefined, slowest: undefined };
const same = (one: Reach, other: Reach): boolean =>
  one.fastest === other.fastest && one.slowest === other.slowest;
const isUnknown = ({ slowest }: Reach): boolean => slowest === undefined;
const isMixed = ({ fastest, slowest }: Reach): boolean => fastest !== slowest;

/** After a model whose rule changes, a load at unknown times changes too, by an unknown amount. */
const changesIn = (
  loads: readonly string[],
  {
    before,
    after,
    held,
  }: { readonly before: Reaches; readonly after: Reaches; readonly held: boolean },
): Change[] =>
  loads.flatMap((load) => {
    const change = { load, before: before.get(load) ?? NONE, after: after.get(load) ?? NONE };
    const kept = same(change.before, change.after) && !(held && isUnknown(change.after));
    return kept || !after.has(load) ? [] : [change];
  });

const slower = ({ before, after }: Change): boolean => (after.slowest ?? 0) > (before.slowest ?? 0);

function changeOf(changes: readonly Change[]): RefreshEffect["change"] {
  const known = changes.filter(({ before, after }) => !isUnknown(before) && !isUnknown(after));
  if (known.some(({ before, after }) => isMixed(after) && !isMixed(before))) {
    return "mixed";
  }
  if (known.length === 0) {
    return "unknown";
  }
  return known.some((change) => slower(change)) ? "less_often" : "more_often";
}

const reachWords = (reach: Reach): string =>
  isMixed(reach)
    ? `${paceWords(reach.fastest)} by one path, ${paceWords(reach.slowest)} by another`
    : paceWords(reach.slowest);

function reasonOf(
  change: RefreshEffect["change"],
  { model }: Compared,
  own: boolean,
  loads: readonly string[],
): string {
  const through = own ? "" : ` through ${model.title}`;
  const what = named(loads);
  switch (change) {
    case "mixed":
      return `Reads ${what} both${through} and by a faster path, so one view can show two ages of the same data. Totals may not agree until ${model.title} is built again.`;
    case "less_often":
      return `Gets new data from ${what} less often${through}.`;
    case "more_often":
      return `Gets new data from ${what} more often${through}.`;
    case "unknown":
      return `Reads ${what}${through}, and how often it would be refreshed isn't known.`;
  }
}

/** The loads one change is about, by title. */
const spoken = (
  change: RefreshEffect["change"],
  changes: readonly Change[],
  titles: Compared["titles"],
): string[] =>
  changes
    .filter(({ after }) =>
      change === "mixed" ? isMixed(after) : isUnknown(after) === (change === "unknown"),
    )
    .map(({ load }) => titles.get(load) ?? load);

export interface Effects {
  readonly effects: RefreshEffect[];
  readonly unchanged: RefreshPreview["unchanged"];
  /** How often each load's data would get to each item. */
  readonly reaches: (node: string) => Reaches;
}

const SHOWN: ReadonlySet<string> = new Set(["intermediate", "model", "cube", "consumer"]);

export function effectsOf(compared: Compared): Effects {
  const { graph, model, titles, before, after } = compared;
  const [was, would] = [reachesOf(graph, before), reachesOf(graph, after)];
  const loads = loadsBehind(graph, model.id);
  const paths = pathsFrom(graph.edges, model.id);
  const titleOf = new Map(graph.nodes.map(({ id, title }) => [id, title]));
  const effects: RefreshEffect[] = [];
  const unchanged: RefreshPreview["unchanged"] = [];
  for (const node of graph.nodes) {
    const { id, title, layer, consumerKind } = node;
    const path = paths.get(id);
    const held = path !== undefined && before.rules.get(model.id) !== after.rules.get(model.id);
    const changes = changesIn(loads, { before: was(id), after: would(id), held });
    if (path !== undefined && changes.length > 0) {
      const change = changeOf(changes);
      effects.push({
        node: id,
        title,
        layer,
        ...(consumerKind === undefined ? {} : { consumerKind }),
        change,
        reason: reasonOf(change, compared, id === model.id, spoken(change, changes, titles)),
        path: path.map((each) => titleOf.get(each) ?? each),
        loads: changes.map((each) => ({
          load: each.load,
          title: titles.get(each.load) ?? each.load,
          before: reachWords(each.before),
          after: reachWords(each.after),
        })),
      });
    } else if (SHOWN.has(layer) && id !== model.id && loads.some((load) => would(id).has(load))) {
      unchanged.push({ node: id, title, layer, reason: keptWords(path !== undefined, model) });
    }
  }
  const order = [...paths.keys()];
  return {
    effects: effects.toSorted((one, other) => order.indexOf(one.node) - order.indexOf(other.node)),
    unchanged: unchanged.filter(({ node }) => !leadsTo(graph, node, model.id)),
    reaches: would,
  };
}

const keptWords = (downstream: boolean, model: LineageNode): string =>
  downstream
    ? `Reads ${model.title}, but already waits at least as long for its data.`
    : `Reads the same loads by another path, not through ${model.title}.`;

/** An input of the model isn't a neighbor it leaves alone. */
const leadsTo = (graph: Compared["graph"], from: string, to: string): boolean =>
  pathsFrom(graph.edges, from).has(to);

/** Limits on age that people stated for this model or one after it, and that the rule breaks. */
export function ageConflicts(
  { graph, model }: Compared,
  stated: ReadonlyMap<string, RefreshRule>,
  { effects, reaches }: Effects,
): RefreshFinding[] {
  const touched = new Set([model.id, ...effects.map(({ node }) => node)]);
  return graph.nodes.flatMap(({ id, name, title }) => {
    const limit = touched.has(id) ? stated.get(name)?.maxAgeHours : undefined;
    const waits = [...reaches(id).values()].map(({ slowest }) => slowest);
    const worst = Math.max(...waits.map((pace) => pace ?? 0));
    return limit === undefined || worst < limit * 60
      ? []
      : [
          {
            level: "conflict" as const,
            code: "older_than_stated",
            node: id,
            text: `${title}'s data may be at most ${String(limit)} hours old, and it would reach it ${paceWords(worst)}.`,
          },
        ];
  });
}

/** A routine that runs more often than its data changes reads the same numbers again. */
export function routineFindings(
  { graph }: Compared,
  { effects, reaches }: Effects,
): RefreshFinding[] {
  const touched = new Set(effects.map(({ node }) => node));
  return graph.nodes.flatMap(({ id, title, runsEvery }) => {
    if (runsEvery === undefined || !touched.has(id)) {
      return [];
    }
    const worst = Math.max(...[...reaches(id).values()].map(({ slowest }) => slowest ?? 0));
    return runsEvery >= worst
      ? []
      : [
          {
            level: "warning" as const,
            code: "runs_more_often",
            node: id,
            text: `${title} runs ${paceWords(runsEvery)} and would often read the same numbers again. That doesn't show it needs newer data: ask its owner.`,
          },
        ];
  });
}
