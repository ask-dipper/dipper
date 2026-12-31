// What a refresh rule for one dbt model would do, worked out from the lineage, the loads' schedules
// and client.yaml (concept/data-stack.md#refresh-rules). It only reads: it writes no file, starts
// nothing, and runs no query.
import type { Context } from "../command.ts";
import { HISTORY_DAYS } from "../dagster/run-window.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError, ifRefused } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { clockOf } from "../loads/preset.ts";
import { loadsShown } from "../loads/shown.ts";
import { readStored } from "../marts/dbt.ts";
import { DAY_MS } from "../schedule/local-time.ts";
import { buildLineage } from "./build.ts";
import { nodeOfDbt } from "./dbt-node.ts";
import { findLineageNodeId } from "./graph.ts";
import { activationOf, readStack, type Stack } from "./refresh-activation.ts";
import { dueOf, ruleFindings, targetProblem } from "./refresh-checks.ts";
import {
  ageConflicts,
  effectsOf,
  incrementalFindings,
  routineFindings,
  type Compared,
} from "./refresh-effects.ts";
import { refreshLoadOf, regularOf, scheduleWords, type Regular } from "./refresh-loads.ts";
import type { DueTimes, Times } from "./refresh-age.ts";
import { loadsBehind, pathsFrom, type Paces } from "./refresh-pace.ts";
import type { PastLoads } from "./refresh-data-age.ts";
import type {
  RefreshChoices,
  RefreshFinding,
  RefreshPreview,
  RefreshRule,
  RefreshStandings,
} from "./refresh-schema.ts";
import { standingsOf } from "./refresh-standing.ts";
import { timingOf } from "./refresh-timing.ts";
import { isAutomatic, named, ruleInFull, ruleWords } from "./refresh-words.ts";
import { rulePath, ruleProblem, rulesIn, withRule } from "./refresh-yaml.ts";
import type { LineageGraph, LineageNode } from "./schema.ts";

/** Everything a rule is weighed against, read once. */
interface Known {
  readonly graph: LineageGraph;
  readonly model: LineageNode;
  readonly kind: string | undefined;
  /** How dbt stores each model that is the model or after it, by node, where known. */
  readonly kinds: ReadonlyMap<string, string>;
  readonly text: string | undefined;
  readonly rules: ReadonlyMap<string, RefreshRule>;
  /** Undefined where Dagster can't list them. */
  readonly loads: ReadonlyMap<string, Regular> | undefined;
  readonly upstream: readonly string[];
  readonly stack: Stack;
}

const nameOf = (model: string): string => model.replace(/^model:/u, "");

/** A model that is gone keeps its rule in client.yaml until someone takes it out. */
const goneModel = (name: string): LineageNode => ({
  id: `model:${name}`,
  name,
  title: name,
  layer: "model",
  group: "",
});

function modelIn(graph: LineageGraph, name: string, rules: Known["rules"]): LineageNode {
  const id = findLineageNodeId(graph, name.startsWith("model:") ? name : `model:${name}`);
  const found = graph.nodes.find((node) => node.id === (id ?? findLineageNodeId(graph, name)));
  if (found === undefined) {
    if (rules.has(nameOf(name))) {
      return goneModel(nameOf(name));
    }
    throw new CommandError("not_found", `No model named ${name} was found in lineage.get.`);
  }
  if (!found.id.startsWith("model:")) {
    throw new CommandError(
      "invalid_input",
      found.layer === "raw"
        ? `${found.title} is a raw table. Its load's own schedule refreshes it: change that with load.schedule.preview.`
        : `${found.title} holds no rows of its own and is worked out when someone opens it. Set the rule on a model it reads.`,
    );
  }
  return found;
}

async function readRegular(context: Context): Promise<ReadonlyMap<string, Regular> | undefined> {
  if (context.loads === undefined) {
    return undefined;
  }
  const listed = await context.loads.list(context.signal).catch(ifRefused(undefined, "upstream"));
  if (listed === undefined) {
    return undefined;
  }
  const shown = await loadsShown(context, listed);
  return new Map(shown.map((load) => [load.name, regularOf(load, context)]));
}

/** What the last builds said of each model, by node. */
function builtKinds({ builds: found }: Stack): Map<string, string> {
  const kinds = new Map<string, string>();
  for (const { id, kind } of found?.runs.flatMap(({ report }) => report?.models ?? []) ?? []) {
    const node = nodeOfDbt(id);
    if (!kinds.has(node)) {
      kinds.set(node, kind);
    }
  }
  return kinds;
}

/**
 * How dbt stores a model, by its files and its last build. Where they differ, one was edited since
 * or Dipper misread it. An incremental model needs the most care, so that answer wins, and then
 * what dbt did.
 */
const CAREFUL = ["microbatch", "incremental"];
const storedBy = (files: string | undefined, built: string | undefined): string | undefined =>
  CAREFUL.find((kind) => kind === files || kind === built) ?? files ?? built;

async function kindsOf(
  context: Context,
  models: readonly LineageNode[],
  stack: Stack,
): Promise<Map<string, string>> {
  const names = models.map(({ name }) => name);
  const files = await readStored(context.repoDir, names).catch(
    ifRefused(new Map<string, string>(), "not_found"),
  );
  const built = builtKinds(stack);
  return new Map(
    models.flatMap(({ id, name, resource }) => {
      const isFile = resource === "seed" || resource === "snapshot";
      const kind = isFile ? resource : storedBy(files.get(name), built.get(id));
      return kind === undefined ? [] : [[id, kind] as const];
    }),
  );
}

async function read(context: Context, name: string): Promise<Known> {
  const [graph, text, loads, stack] = await Promise.all([
    buildLineage(context),
    readClientYaml(context),
    readRegular(context),
    readStack(context),
  ]);
  const rules = rulesIn(text);
  const model = modelIn(graph, name, rules);
  const after = pathsFrom(graph.edges, model.id);
  const models = graph.nodes.filter(({ id }) => after.has(id) && id.startsWith("model:"));
  const kinds = await kindsOf(context, models, stack);
  return {
    graph,
    model,
    kind: kinds.get(model.id),
    kinds,
    text,
    rules,
    loads,
    upstream: loadsBehind(graph, model.id),
    stack,
  };
}

const titlesOf = ({ loads }: Known): Map<string, string> =>
  new Map([...(loads ?? [])].map(([name, { load }]) => [name, load.title]));

const titleIn = (known: Known) => {
  const titles = titlesOf(known);
  return (load: string): string => titles.get(load) ?? load;
};

/** The loads' runs that ended lately, or none where Dagster can't list them. */
async function readPast({ runs, now, signal }: Context): Promise<PastLoads> {
  const since = new Date(now().getTime() - HISTORY_DAYS * DAY_MS).toISOString();
  const found = await runs
    ?.history({ since }, signal)
    .catch(ifRefused(undefined, "upstream", "not_set_up"));
  return found?.runs ?? [];
}

/** Where every model with a rule stands. */
export async function refreshStandings(context: Context): Promise<RefreshStandings> {
  const rules = rulesIn(await readClientYaml(context));
  if (rules.size === 0) {
    return { rules: [] };
  }
  const [graph, loads, stack, past] = await Promise.all([
    buildLineage(context),
    readRegular(context),
    readStack(context),
    readPast(context),
  ]);
  const gap =
    loads === undefined || stack.held === "unread" || stack.builds === undefined
      ? "Dagster didn't answer everything, so some of this is unknown. Reconnect it and look again."
      : undefined;
  return {
    rules: standingsOf({ graph, rules, loads, stack, past, now: context.now() }),
    ...(gap === undefined ? {} : { gap }),
  };
}

/** The model's rule now, and what a new one may follow. */
export async function refreshChoices(context: Context, name: string): Promise<RefreshChoices> {
  const known = await read(context, name);
  const { graph, model, kind, loads, rules, upstream, stack } = known;
  const rule = rules.get(model.name) ?? {};
  const past = rules.has(model.name) ? await readPast(context) : [];
  const [standing] = standingsOf({
    ...{ graph, rules, loads, stack, past, now: context.now() },
    only: model.name,
  });
  const problem = targetProblem(model.name, kind);
  return {
    node: model.id,
    name: model.name,
    rule,
    words: ruleWords(rule, titleIn(known)),
    timezone: context.timezone,
    ...(kind === undefined ? {} : { kind }),
    ...(problem === undefined ? {} : { problem }),
    loads: upstream.flatMap((load) => {
      const regular = loads?.get(load);
      return regular === undefined ? [] : [refreshLoadOf(regular, context.now())];
    }),
    ...(standing === undefined ? {} : { standing }),
    // Whether a rule with a trigger could be saved. Automatic always can.
    activation: activationOf(stack, { at: "00:00" }),
  };
}

/** How often each load runs and each model with a rule is due, under these rules. */
function pacesOf(
  { loads }: Known,
  rules: ReadonlyMap<string, RefreshRule>,
  { now, timezone }: Context,
): Paces {
  const held = [...rules].filter(([, rule]) => !isAutomatic(rule));
  return {
    loads: new Map(
      [...(loads ?? [])].map(([name, { pace, starts }]): [string, Times] => [
        name,
        { pace, at: pace === undefined ? [] : starts.map((at) => Date.parse(at)) },
      ]),
    ),
    rules: new Map(
      held.map(([name, rule]): [string, DueTimes] => [
        `model:${name}`,
        dueOf({ rule, loads, timezone, now }),
      ]),
    ),
  };
}

/** Data waits at two models in turn when one reads the other and each has a rule of its own. */
function chainFindings({ graph, model, rules }: Known, rule: RefreshRule): RefreshFinding[] {
  if (isAutomatic(rule)) {
    return [];
  }
  const after = pathsFrom(graph.edges, model.id);
  return graph.nodes.flatMap(({ id, name, title }) => {
    const own = rules.get(name);
    const waits = id.startsWith("model:") && own !== undefined && !isAutomatic(own);
    if (!waits || id === model.id) {
      return [];
    }
    const isAfter = after.has(id);
    if (!isAfter && !pathsFrom(graph.edges, id).has(model.id)) {
      return [];
    }
    const [first, second] = isAfter ? [model.title, title] : [title, model.title];
    return [
      {
        level: "warning" as const,
        code: "waits_twice",
        node: id,
        text: `${title} has a rule of its own. Data can wait for ${first} and then again for ${second}, so it can be older there than either rule alone says.`,
      },
    ];
  });
}

const NOT_SEEN: RefreshFinding = {
  level: "gap",
  code: "others_unseen",
  text: "This lists only what you can open. Other people's apps, alerts and routines, and tools that read the warehouse outside Dipper, may use this data too. Dipper can't tell you about those.",
};

function gapsOf({ upstream, loads, graph }: Known): RefreshFinding[] {
  const unknown = upstream.filter((name) => loads?.get(name)?.pace === undefined);
  const titled = unknown.map((name) => loads?.get(name)?.load.title ?? name);
  const gap = (code: string, text: string): RefreshFinding => ({ level: "gap", code, text });
  return [
    ...(loads !== undefined && unknown.length > 0
      ? [
          gap(
            "unknown_times",
            `${named(titled)} ${unknown.length === 1 ? "has" : "have"} no regular times Dipper can work out, so how old that data gets isn't known.`,
          ),
        ]
      : []),
    ...(loads === undefined
      ? [
          gap(
            "loads_unknown",
            "Dipper can't list the loads right now, so it can't say how often data arrives or how old it would get. Reconnect Dagster and try again.",
          ),
        ]
      : []),
    ...(loads !== undefined && upstream.length === 0
      ? [
          gap(
            "no_loads",
            "Lineage shows no load this model reads, so nothing says how fresh its data is.",
          ),
        ]
      : []),
    ...(graph.stagingWarning === undefined
      ? []
      : [gap("lineage_partial", `Part of the lineage is missing: ${graph.stagingWarning}`)]),
    NOT_SEEN,
  ];
}

function checked(rule: RefreshRule): void {
  const problem = ruleProblem(rule);
  if (problem !== undefined) {
    throw new CommandError("invalid_input", problem);
  }
}

const isBlocker = ({ level }: RefreshFinding): boolean => level === "blocker";

/** What the rule would change, without changing anything. */
export async function refreshPreview(
  context: Context,
  name: string,
  rule: RefreshRule,
): Promise<RefreshPreview> {
  checked(rule);
  const known = await read(context, name);
  const { graph, model, kind, kinds, loads, upstream, text = "" } = known;
  const { timezone, now } = context;
  const next = new Map([...known.rules, [model.name, rule]]);
  const compared: Compared = {
    graph,
    model,
    titles: titlesOf(known),
    before: pacesOf(known, known.rules, context),
    after: pacesOf(known, next, context),
  };
  const found = effectsOf(compared);
  const reaches = found.reaches(model.id);
  const own = ruleFindings({ model, kind, rule, loads, upstream, timezone, now, reaches });
  const due = dueOf({ rule, loads, timezone, now });
  // A rule that is never met has no effects to compare.
  const usable = isAutomatic(rule) || due.pace !== undefined;
  const { effects, unchanged } = usable ? found : { effects: [], unchanged: [] };
  const findings = [
    ...own,
    ...(usable && !own.some(isBlocker) ? ageConflicts(compared, next, found) : []),
    ...(usable ? routineFindings(compared, found) : []),
    ...(usable ? incrementalFindings(compared, { kinds, rules: next }, found) : []),
    ...chainFindings(known, rule),
    ...gapsOf(known),
  ];
  const after = withRule(text, model.name, rule);
  const preview = {
    node: model.id,
    name: model.name,
    timezone,
    before: ruleInFull(known.rules.get(model.name) ?? {}, titleIn(known)),
    after: ruleInFull(rule, titleIn(known)),
    changes: after !== withRule(text, model.name, known.rules.get(model.name) ?? {}),
    ok: !findings.some(isBlocker),
    setting: settingOf(model.name, rule),
    timing: timingOf({
      name: model.title,
      rule,
      timezone,
      loads: upstream.flatMap((load) => loads?.get(load) ?? []),
      words: (load) => scheduleWords(load, now()),
    }),
    findings,
    effects,
    unchanged,
    activation: activationOf(known.stack, rule),
  };
  // The next times move with the clock, so the schedules they come from stand in for them.
  const clocks = upstream.map((load) => [load, loads?.get(load)?.on, clockIn(loads?.get(load))]);
  return {
    version: hashOf(JSON.stringify([text, after, kind, clocks, preview])),
    ...preview,
    next: [...due.next],
  };
}

const clockIn = (load: Regular | undefined) =>
  load?.schedule === undefined ? undefined : clockOf(load.schedule);

function settingOf(model: string, rule: RefreshRule): RefreshPreview["setting"] {
  const yaml = withRule("dbt:\n", model, rule);
  return { path: rulePath(model), ...(yaml.includes(model) ? { yaml } : {}) };
}
