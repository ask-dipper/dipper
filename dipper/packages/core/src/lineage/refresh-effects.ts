// What a refresh rule does to everything after its model: whose data would come less often, who
// would read one load at two ages, and what stays as it is. It covers only the items the caller
// sees, and says nothing of any others.
import { LONGEST_BUILD } from "./refresh-checks.ts";
import type { Paces, Reach, Reaches } from "./refresh-pace.ts";
import { loadsBehind, pathsFrom, reachesOf } from "./refresh-pace.ts";
import type {
  RefreshEffect,
  RefreshFinding,
  RefreshPreview,
  RefreshRule,
} from "./refresh-schema.ts";
import { ageWords, isAutomatic, named, paceWords } from "./refresh-words.ts";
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

const NONE: Reach = { fastest: undefined, slowest: undefined, age: undefined, mixed: false };
const same = (one: Reach, other: Reach): boolean =>
  one.fastest === other.fastest &&
  one.slowest === other.slowest &&
  one.age === other.age &&
  one.mixed === other.mixed;
const isUnknown = ({ slowest }: Reach): boolean => slowest === undefined;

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

/** Whether something waits longer than before. Data that comes no later may still come less often. */
const grew = (before: Reach, after: Reach, part: "fastest" | "slowest" | "age"): boolean =>
  (after[part] ?? 0) > (before[part] ?? 0);
const isSlower = ({ before, after }: Change): boolean =>
  grew(before, after, "slowest") || grew(before, after, "fastest");
const isFaster = ({ before, after }: Change): boolean =>
  grew(after, before, "slowest") || grew(after, before, "fastest");
const isOlder = ({ before, after }: Change): boolean => grew(before, after, "age");

function changeOf(changes: readonly Change[]): RefreshEffect["change"] {
  const known = changes.filter(({ before, after }) => !isUnknown(before) && !isUnknown(after));
  if (known.some(({ before, after }) => after.mixed && !before.mixed)) {
    return "mixed";
  }
  if (known.length === 0) {
    return "unknown";
  }
  if (known.some((change) => isSlower(change))) {
    return "less_often";
  }
  if (known.some((change) => isOlder(change))) {
    return "older";
  }
  return known.some((change) => isFaster(change)) ? "more_often" : "newer";
}

function reachWords({ fastest, slowest, age, mixed }: Reach): string {
  const pace =
    fastest === slowest
      ? paceWords(slowest)
      : `${paceWords(fastest)} by one path, ${paceWords(slowest)} by another`;
  const waits = age !== undefined && slowest !== undefined && age > slowest;
  return `${pace}${waits ? `, ${ageWords(age)}` : ""}${mixed && fastest === slowest ? ", at two ages" : ""}`;
}

const ARRIVES: Readonly<Record<"less_often" | "older" | "more_often" | "newer", string>> = {
  less_often: "less often",
  older: "as often, but later",
  more_often: "more often",
  newer: "as often, but sooner",
};

function reasonOf(
  change: RefreshEffect["change"],
  { model }: Compared,
  { own, mixed, loads }: { own: boolean; mixed: boolean; loads: readonly string[] },
): string {
  const through = own ? "" : ` through ${model.title}`;
  const what = named(loads);
  if (change === "mixed") {
    return `Reads ${what} both${through} and by another path, so one view can show two ages of the same data. Totals may not agree until every table it reads is built again.`;
  }
  if (change === "unknown") {
    return what === ""
      ? `Reads ${own ? "loads" : model.title}, and which loads feed ${own ? "it" : "that"} isn't known, so what would change isn't either.`
      : `Reads ${what}${through}, and how often it would be refreshed isn't known.`;
  }
  return `Gets new data from ${what} ${ARRIVES[change]}${through}.${mixed ? " It still reads two ages of the same data." : ""}`;
}

/** The loads one change is about, by title. */
const spoken = (
  change: RefreshEffect["change"],
  changes: readonly Change[],
  titles: Compared["titles"],
): string[] =>
  changes
    .filter(({ after }) =>
      change === "mixed" ? after.mixed : isUnknown(after) === (change === "unknown"),
    )
    .map(({ load }) => titles.get(load) ?? load);

export interface Effects {
  readonly effects: RefreshEffect[];
  readonly unchanged: RefreshPreview["unchanged"];
  /** How often each load's data would get to each item. */
  readonly reaches: (node: string) => Reaches;
}

const SHOWN: ReadonlySet<string> = new Set(["intermediate", "model", "cube", "consumer"]);

function effectOn(
  { id, title, layer, consumerKind }: LineageNode,
  compared: Compared,
  { changes, path }: { readonly changes: readonly Change[]; readonly path: string[] },
): RefreshEffect {
  const { model, titles } = compared;
  const change = changeOf(changes);
  return {
    node: id,
    title,
    layer,
    ...(consumerKind === undefined ? {} : { consumerKind }),
    change,
    reason: reasonOf(change, compared, {
      own: id === model.id,
      mixed: changes.some((each) => each.after.mixed),
      loads: spoken(change, changes, titles),
    }),
    path,
    loads: changes.map((each) => ({
      load: each.load,
      title: titles.get(each.load) ?? each.load,
      before: reachWords(each.before),
      after: reachWords(each.after),
    })),
  };
}

export function effectsOf(compared: Compared): Effects {
  const { graph, model, before, after } = compared;
  const [was, would] = [reachesOf(graph, before), reachesOf(graph, after)];
  const loads = loadsBehind(graph, model.id);
  const paths = pathsFrom(graph.edges, model.id);
  const titleOf = new Map(graph.nodes.map(({ id, title }) => [id, title]));
  const effects: RefreshEffect[] = [];
  const unchanged: RefreshPreview["unchanged"] = [];
  const isChanged =
    JSON.stringify(before.rules.get(model.id)) !== JSON.stringify(after.rules.get(model.id));
  for (const node of graph.nodes) {
    const { id, title, layer } = node;
    const path = paths.get(id);
    const held = path !== undefined && isChanged;
    const changes = changesIn(loads, { before: was(id), after: would(id), held });
    // With no load known to feed the model, nobody can say what a rule does to what reads it.
    if (path !== undefined && (changes.length > 0 || (held && loads.length === 0))) {
      const shown = path.map((each) => titleOf.get(each) ?? each);
      effects.push(effectOn(node, compared, { changes, path: shown }));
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
    const ages = [...reaches(id).values()].map(({ age }) => age ?? 0);
    const oldest = Math.max(0, ...ages);
    return limit === undefined || oldest < limit * 60
      ? []
      : [
          {
            level: "conflict" as const,
            code: "older_than_stated",
            node: id,
            text: `${title}'s data may be at most ${String(limit)} hours old, and it would get ${ageWords(oldest)}.`,
          },
        ];
  });
}

/** A routine that runs more often than any of its data changes reads the same numbers again. */
export function routineFindings(
  { graph }: Compared,
  { effects, reaches }: Effects,
): RefreshFinding[] {
  const touched = new Set(effects.map(({ node }) => node));
  return graph.nodes.flatMap(({ id, title, runsEvery }) => {
    if (runsEvery === undefined || !touched.has(id)) {
      return [];
    }
    const paces = [...reaches(id).values()].map(({ fastest }) => fastest ?? 0);
    return paces.length === 0 || runsEvery >= Math.min(...paces)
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

const DAY = 24 * 60;

/** Why rows that wait at the model could be left out of an incremental one that reads it. */
function lateFinding(
  { id, title }: LineageNode,
  { model, rereadDays, oldest }: LateRows,
): RefreshFinding | undefined {
  const late = { code: "incremental_after", node: id };
  if (rereadDays === undefined) {
    return {
      ...{ ...late, level: "blocker" },
      text: `${title} is incremental and reads ${model.title}, so it would get rows late, and nothing says how many days its SQL reads again. Give ${title} a rule with that number first.`,
    };
  }
  if (rereadDays * DAY - LONGEST_BUILD > oldest) {
    return undefined;
  }
  return oldest === Infinity
    ? {
        ...{ ...late, level: "warning" },
        text: `${title} reads ${String(rereadDays)} days again, and Dipper can't tell how late rows from ${model.title} would reach it. If they wait longer than that, it stops until its rows are built again.`,
      }
    : {
        ...{ ...late, level: "blocker" },
        text: `${title} reads ${String(rereadDays)} days again, and rows would wait at least that long at ${model.title}, so it would leave rows out.`,
      };
}

/** Rules upstream that hold only while this incremental model says how many days it reads again. */
function upstreamFindings(
  { graph, model }: Pick<Compared, "graph" | "model">,
  rules: ReadonlyMap<string, RefreshRule>,
): RefreshFinding[] {
  return graph.nodes.flatMap(({ id, name, title }) => {
    const rule = id.startsWith("model:") && id !== model.id ? rules.get(name) : undefined;
    return rule === undefined || isAutomatic(rule) || !pathsFrom(graph.edges, id).has(model.id)
      ? []
      : [
          {
            level: "warning" as const,
            code: "rule_upstream",
            node: id,
            text: `${title} waits by a rule of its own, which works only while ${model.title} says how many days it reads again. Without that, ${title} is built after any load it reads.`,
          },
        ];
  });
}

interface LateRows {
  readonly model: LineageNode;
  readonly rereadDays: number | undefined;
  readonly oldest: number;
}

/** How dbt stores a model of which every build reads all input rows again. */
const READS_ALL: ReadonlySet<string> = new Set(["table", "view", "ephemeral"]);

const kindUnknown = ({ id, title }: LineageNode, model: LineageNode): RefreshFinding => ({
  ...{ level: "warning", code: "kind_unknown", node: id },
  text: `Dipper can't tell how dbt stores ${title}, which reads ${model.title}. If its builds only add rows, Dipper Connectors won't apply this rule, and says so in its next build.`,
});

const keepsRows = (
  { id, title }: LineageNode,
  model: LineageNode,
  kind: string,
): RefreshFinding => ({
  ...{ level: "blocker", code: "incremental_after", node: id },
  text: `${title} is stored as ${kind} and reads ${model.title}. Its builds may keep earlier rows and leave out late ones, so Dipper Connectors wouldn't apply this rule.`,
});

/**
 * An incremental model reads only recent rows, so one that gets them late can leave them out.
 * Dipper Connectors doesn't apply a rule while one downstream doesn't say how far back it reads.
 */
export function incrementalFindings(
  { graph, model }: Compared,
  {
    kinds,
    rules,
  }: {
    readonly kinds: ReadonlyMap<string, string>;
    readonly rules: ReadonlyMap<string, RefreshRule>;
  },
  { reaches }: Pick<Effects, "reaches">,
): RefreshFinding[] {
  const rule = rules.get(model.name);
  if (rule === undefined || isAutomatic(rule)) {
    return kinds.get(model.id) === "incremental" ? upstreamFindings({ graph, model }, rules) : [];
  }
  const after = pathsFrom(graph.edges, model.id);
  return graph.nodes.flatMap((node) => {
    if (node.id === model.id || !after.has(node.id) || !node.id.startsWith("model:")) {
      return [];
    }
    const kind = kinds.get(node.id);
    if (kind === undefined) {
      return [kindUnknown(node, model)];
    }
    if (READS_ALL.has(kind)) {
      return [];
    }
    const ages = [...reaches(node.id).values()].map(({ age }) => age ?? Infinity);
    if (kind !== "incremental") {
      return [keepsRows(node, model, kind)];
    }
    const { rereadDays } = rules.get(node.name) ?? {};
    return lateFinding(node, { model, rereadDays, oldest: Math.max(0, ...ages) }) ?? [];
  });
}
