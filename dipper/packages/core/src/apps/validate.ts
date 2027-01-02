// The app checks in `dipper validate`: each app file's own checks, then the ones that need Cube.
// Members must exist, the app's `access` must be no wider than its members allow, and weekly
// buckets need the client's custom week, as buckets of minutes need theirs (concept/access.md,
// concept/datasets.md#dates).
import { personKey } from "../access/person.ts";
import { accessNames, policyNamesOf, type AccessNames } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { loadMeta, type CubeConnection, type Members } from "../cube/client.ts";
import {
  incompatibleSplitProblems,
  type QueryParts,
  type VisibleSets,
} from "../cube/join-error.ts";
import { membersFor } from "../cube/request.ts";
import type { Weekday } from "../dates/calendar.ts";
import { customMinutes, missingGranularity } from "../dates/grain.ts";
import { readModelReach, type ModelReach } from "../model/view-reach.ts";
import type { FileReport } from "../repo/files.ts";
import { reportEach, type Repo } from "../repo-validation.ts";
import { functionDatasets, publishedFunctionProblems } from "./function-datasets.ts";
import { sandboxUnavailableError } from "../sandbox/unavailable.ts";
import { appFile, listAppIds, readApp } from "./files.ts";
import {
  segmentOptions,
  datasetMembers,
  isDerived,
  type App,
  type CubeDataset,
} from "@dipper/contracts";
import { customWeek, customWeekHint } from "./weeks.ts";

/** Checks every app in the repo. Apps with their own problems skip the Cube checks. */
export async function validateApps(repo: Repo): Promise<FileReport[]> {
  const lookup = lookupFor(repo.cube);
  return reportEach(repo, { listIds: listAppIds, file: appFile, read: readApp }, async ({ app }) =>
    cubeProblems(app, repo, lookup),
  );
}

/**
 * One app's checks that need Cube, as `dipper validate` runs them, for a draft and for an app about
 * to publish. They suggest only what the person can see.
 */
export async function appCubeProblems(context: Context, app: App): Promise<string[]> {
  const { repoDir, cube, weekStart, person } = context;
  const names = accessNames(await readAccessFile(repoDir));
  const lookup = lookupFor(cube);
  const problems = await cubeProblems(
    app,
    { repoDir, cube, weekStart, ...names },
    lookup,
    async () => lookup.members(policyNamesOf(person)),
  );
  return functionDatasets(app).length > 0 && context.sandbox === undefined
    ? [...problems, sandboxUnavailableError(context, "Function datasets").message]
    : problems;
}

/** What the app checks read from Cube, each read once for all the apps they check. */
interface Lookup {
  readonly members: (groups: readonly string[]) => Promise<Members>;
  /** The names of the segments the groups see. */
  readonly segments: (groups: readonly string[]) => Promise<ReadonlySet<string>>;
}

function lookupFor(cube: CubeConnection): Lookup {
  const loaded = new Map<string, Promise<ReadonlySet<string>>>();
  return {
    members: membersFor(cube),
    segments: async (groups) => {
      const key = groups.join(",");
      const segments = loaded.get(key) ?? segmentsIn(cube, groups);
      loaded.set(key, segments);
      return segments;
    },
  };
}

async function segmentsIn(cube: CubeConnection, groups: readonly string[]): Promise<Set<string>> {
  const meta = await loadMeta(cube, groups);
  return new Set(meta.cubes.flatMap((c) => (c.segments ?? []).map(({ name }) => name)));
}

/** `seen` is what the reader can see, for one who may not see the whole model. */
async function cubeProblems(
  app: App,
  repo: Repo,
  lookup: Lookup,
  seen?: () => Promise<Members>,
): Promise<string[]> {
  const { members } = lookup;
  const [model, reach] = await Promise.all([members(repo.groups), readModelReach(repo.repoDir)]);
  const used = membersOf(app);
  const missing = used.filter((member) => !model.has(member));
  const problems = missing.map((member) => `${member} isn't in the Cube model.`);
  const shared = await sharingReview(app, { ...repo, model, members, used });
  const segments = await notSegments(app, model, async () => lookup.segments(repo.groups));
  return [
    ...problems,
    ...shared.problems,
    ...segments,
    ...(await publishedFunctionProblems(app, repo.repoDir)),
    ...weekProblems(app, model, repo.weekStart),
    ...minuteProblems(app, model),
    ...(await multiFactProblems(app, { model, reach, seen })),
  ];
}

/** Each member a dataset lists in its segments that the model has, but not as a segment. */
async function notSegments(
  app: App,
  model: Members,
  segmentsOf: () => Promise<ReadonlySet<string>>,
): Promise<string[]> {
  const listed = Object.entries(app.datasets ?? {}).flatMap(([name, dataset]) =>
    isDerived(dataset)
      ? []
      : (dataset.segments ?? [])
          .filter((member) => model.has(member))
          .map((member) => ({ name: `Dataset ${name}`, member })),
  );
  for (const [name, members] of segmentChoices(app)) {
    for (const member of members) {
      if (model.has(member)) {
        listed.push({ name: `Input ${name}`, member });
      }
    }
  }
  if (listed.length === 0) {
    return [];
  }
  const segments = await segmentsOf();
  return listed
    .filter(({ member }) => !segments.has(member))
    .map(({ name, member }) => `${name} lists ${member} in segments, and it isn't a segment.`);
}

function visibleFromMembers(model: Members, reach: ModelReach): VisibleSets {
  const cubes = new Set<string>();
  const measures = new Set<string>();
  const dimensions = new Set<string>(model.keys());
  for (const member of model.keys()) {
    const dot = member.indexOf(".");
    const owner = dot === -1 ? member : member.slice(0, dot);
    const short = dot === -1 ? "" : member.slice(dot + 1);
    cubes.add(owner);
    const inView = reach.views.get(owner)?.measureFacts(short) !== undefined;
    const inCube = reach.cubes.get(owner)?.measures?.some((m) => m.name === short) === true;
    if (inView || inCube) {
      measures.add(member);
    }
  }
  return { measures, dimensions, cubes };
}

function datasetQueryParts(dataset: CubeDataset, inputs: App["inputs"]): QueryParts {
  return {
    measures: dataset.measures,
    dimensions: dataset.dimensions,
    segments: [
      ...(dataset.segments ?? []),
      ...(dataset.segmentInputs ?? []).flatMap(
        (ref) => segmentOptions(inputs?.[ref.slice(1)]) ?? [],
      ),
    ],
    timeDimensions: dataset.timeDimension === undefined ? [] : [dataset.timeDimension],
    filters: dataset.filters,
    order: dataset.order,
  };
}

interface Splits {
  readonly model: Members;
  readonly reach: ModelReach;
  readonly seen: (() => Promise<Members>) | undefined;
}

/** The splits no join allows. Only a draft that has one pays to read what its editor can see. */
async function multiFactProblems(app: App, { model, reach, seen }: Splits): Promise<string[]> {
  if (reach.views.size === 0 && reach.cubes.size === 0) {
    return [];
  }
  const visible = visibleFromMembers(model, reach);
  const problems = splitProblems(app, visible, reach);
  if (problems.length === 0 || seen === undefined) {
    return problems;
  }
  const { dimensions, cubes } = visibleFromMembers(await seen(), reach);
  return splitProblems(app, { ...visible, dimensions, cubes }, reach);
}

function splitProblems(app: App, visible: VisibleSets, reach: ModelReach): string[] {
  return Object.entries(app.datasets ?? {}).flatMap(([name, dataset]) => {
    if (isDerived(dataset)) {
      return [];
    }
    return incompatibleSplitProblems(datasetQueryParts(dataset, app.inputs), visible, reach).map(
      (problem) => `Dataset ${name}: ${problem}`,
    );
  });
}

/** The groups the app is shared with: everyone for a workspace app. */
function sharedWith(app: App): readonly string[] {
  return app.access?.visibility === "workspace" ? ["everyone"] : (app.access?.groups ?? []);
}

interface Sharing {
  /** Members referenced by the app's datasets, sheets and inputs. */
  readonly used: readonly string[];
  /** The model as every group and scope together sees it. */
  readonly model: Members;
  readonly members: (groups: readonly string[]) => Promise<Members>;
  readonly scopes?: readonly string[];
  readonly carried?: ReadonlyMap<string, readonly string[]>;
  /** Every name Cube gets for each person, by their email's key. */
  readonly held?: ReadonlyMap<string, readonly string[]>;
}

/** What a group the app is shared with can't see of the members the app uses. */
interface Hidden {
  readonly group: string;
  /** Members no scope shows the group, so nobody who is only in it ever sees them. */
  readonly closed: readonly string[];
  /** Members a scope shows, so people in the group who lack the scope see "Restricted". */
  readonly scoped: readonly string[];
}

async function hiddenFrom(app: App, sharing: Sharing): Promise<Hidden[]> {
  const { model, members, scopes = [], carried } = sharing;
  const used = sharing.used.filter((member) => model.has(member));
  const hidden: Hidden[] = [];
  for (const group of sharedWith(app)) {
    const names = [...new Set(["everyone", group, ...(carried?.get(group) ?? [])])];
    const visible = await members(names);
    const missing = used.filter((member) => !visible.has(member));
    const withScopes = missing.length === 0 ? visible : await members([...names, ...scopes]);
    hidden.push({
      group,
      closed: missing.filter((member) => !withScopes.has(member)),
      scoped: missing.filter((member) => withScopes.has(member)),
    });
  }
  return hidden;
}

/**
 * What each person the app names can't see of it. Nobody is refused for it, since Cube keeps it from
 * them, unless the app has shared tables others could copy it into.
 */
async function hiddenFromPeople(app: App, sharing: Sharing): Promise<Map<string, string[]>> {
  const { model, members, held } = sharing;
  const used = sharing.used.filter((member) => model.has(member));
  const hidden = new Map<string, string[]>();
  for (const { email } of app.access?.people ?? []) {
    const visible = await members(held?.get(personKey(email)) ?? ["everyone"]);
    const missing = used.filter((member) => !visible.has(member));
    if (missing.length > 0) {
      hidden.set(email, missing);
    }
  }
  return hidden;
}

interface SharingReview {
  readonly problems: string[];
  readonly restricted: string[];
}

/**
 * A group that cannot see a member even with every scope blocks sharing. A member visible
 * with a scope only needs a note for people without it — except on custom apps with shared
 * writable tables, where copying scoped data (such as pii) into a table visible to people
 * without that scope is blocked (concept/custom-apps.md).
 */
async function sharingReview(app: App, sharing: Sharing): Promise<SharingReview> {
  const workspace = app.access?.visibility === "workspace";
  const hidden = await hiddenFrom(app, sharing);
  const byPerson = [...(await hiddenFromPeople(app, sharing))];
  const hasSharedTables =
    app.custom !== undefined && (app.custom.capabilities.tables?.length ?? 0) > 0;
  const closedProblems = hidden
    .filter(({ closed }) => closed.length > 0)
    .map(({ group, closed }) => sharedTooWidely(group, closed, workspace));
  const scopedEntries = hidden.filter(({ scoped }) => scoped.length > 0);
  if (hasSharedTables) {
    return {
      problems: [
        ...closedProblems,
        ...scopedEntries.map(({ group, scoped }) =>
          scopedWithSharedTables(group, scoped, workspace),
        ),
        ...byPerson.map(([email, missing]) => scopedWithSharedTables(email, missing, false)),
      ],
      restricted: [],
    };
  }
  return {
    problems: closedProblems,
    restricted: [
      ...scopedEntries.map(({ group, scoped }) => restrictedFor(group, scoped, workspace)),
      ...byPerson.map(
        ([email, missing]) =>
          `${email} sees "Restricted" in place of ${missing.join(", ")}, which their groups and scopes don't show.`,
      ),
    ],
  };
}

/** Every part of the app its Cube checks go by. The same parts pass, or fail, the same checks. */
export const checkedReads = ({ datasets, inputs, access }: App): string =>
  JSON.stringify([datasets ?? {}, inputs ?? {}, access ?? {}]);

/** Review the proposed visibility before saving. A private app needs no Cube reads. */
export async function checkSharing(
  app: App,
  cube: CubeConnection,
  names: AccessNames,
): Promise<SharingReview> {
  const used = membersOf(app);
  const shared = sharedWith(app).length + (app.access?.people?.length ?? 0);
  if (shared === 0 || used.length === 0) {
    return { problems: [], restricted: [] };
  }
  const members = membersFor(cube);
  return sharingReview(app, { ...names, model: await members(names.groups), members, used });
}

function restrictedFor(group: string, scoped: readonly string[], workspace: boolean): string {
  const who = workspace ? "People" : `People in ${group}`;
  return `${who} who don't hold the scope that shows ${scoped.join(", ")} see "Restricted" in its place.`;
}

function scopedWithSharedTables(
  group: string,
  scoped: readonly string[],
  workspace: boolean,
): string {
  const who = workspace ? "everyone" : group;
  return `This custom app declares shared tables and reads scoped member(s) ${scoped.join(", ")}, which ${who} can't see without the scope. Restrict access to groups that carry the scope or remove those members before sharing.`;
}

function sharedTooWidely(group: string, hidden: readonly string[], workspace: boolean): string {
  const list = hidden.join(", ");
  return workspace
    ? `Everyone who can sign in sees the app, but the everyone group can't see ${list}. Make it restricted with access: { visibility: restricted, groups: [...] }.`
    : `The app is shared with ${group}, which can't see ${list}.`;
}

/**
 * Every member the app's datasets and inputs name, once each. A derived dataset names none of its
 * own: it reads datasets declared above it in the app, whose members are counted here, so an app
 * can't be shared with a group that can't see what a derived dataset is worked out from.
 */
export function membersOf(app: App): string[] {
  const fromDatasets = Object.values(app.datasets ?? {}).flatMap(datasetMembers);
  for (const sheet of app.workbook?.sheets ?? []) {
    if (sheet.kind === "warehouse") {
      fromDatasets.push(...datasetMembers(sheet.source.dataset));
    }
  }
  const fromInputs = Object.values(app.inputs ?? {}).flatMap((input) =>
    input.type === "select" && !Array.isArray(input.options) ? [input.options.dimension] : [],
  );
  const fromCustom = app.custom?.capabilities.queries ?? [];
  return [
    ...new Set([
      ...fromDatasets,
      ...fromInputs,
      ...fromCustom,
      ...segmentChoices(app).flatMap(([, members]) => members),
    ]),
  ];
}

function segmentChoices(app: App): [string, string[]][] {
  return Object.entries(app.inputs ?? {}).flatMap(([name, input]) => {
    const options = segmentOptions(input);
    return options === undefined ? [] : [[name, options]];
  });
}

/** When weeks don't start on Monday, weekly buckets need the custom week in the model. */
function weekProblems(app: App, model: Members, weekStart: Weekday): string[] {
  const week = customWeek(weekStart);
  if (week === undefined) {
    return [];
  }
  const weekly = Object.values(app.datasets ?? {}).flatMap((dataset) => {
    const timeDimension = isDerived(dataset) ? undefined : dataset.timeDimension;
    return timeDimension?.granularity === "week" ? [timeDimension.dimension] : [];
  });
  return [...new Set(weekly)]
    .filter((dimension) => model.has(dimension) && model.get(dimension)?.includes(week) !== true)
    .map(
      (dimension) =>
        `Weeks start on ${weekStart}, so ${dimension} needs a custom week in the Cube model: ${customWeekHint(weekStart)}.`,
    );
}

/** Buckets of 5, 10, 15, or 30 minutes need a custom granularity of that name in the model. */
function minuteProblems(app: App, model: Members): string[] {
  const used = Object.values(app.datasets ?? {}).flatMap((dataset) => {
    const timeDimension = isDerived(dataset) ? undefined : dataset.timeDimension;
    const grain = timeDimension?.granularity;
    return timeDimension === undefined || grain === undefined || customMinutes(grain) === undefined
      ? []
      : [{ dimension: timeDimension.dimension, grain }];
  });
  const problems = used
    .filter(({ dimension, grain }) => model.get(dimension)?.includes(grain) === false)
    .map(({ dimension, grain }) => missingGranularity(dimension, grain));
  return [...new Set(problems)];
}
