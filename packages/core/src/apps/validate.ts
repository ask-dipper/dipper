// The app checks in `dipper validate`: each app file's own checks, then the ones that need Cube.
// Members must exist, the app's `access` must be no wider than its members allow, and weekly
// buckets need the client's custom week, as buckets of minutes need theirs (concept/access.md,
// concept/datasets.md#dates).
import type { AccessNames } from "../access/access.ts";
import { loadMembers, loadMeta, type CubeConnection, type Members } from "../cube/client.ts";
import {
  incompatibleSplitProblems,
  type QueryParts,
  type VisibleSets,
} from "../cube/join-error.ts";
import type { Weekday } from "../dates/calendar.ts";
import { customMinutes, missingGranularity } from "../dates/grain.ts";
import { readModelReach, type ModelReach } from "../model/view-reach.ts";
import type { FileReport } from "../repo/files.ts";
import { appFile, listAppIds, readApp } from "./files.ts";
import { datasetMembers, isDerived, type App, type CubeDataset } from "@dipper/contracts";
import { customWeek, customWeekHint } from "./weeks.ts";

export interface Repo {
  readonly repoDir: string;
  readonly cube: CubeConnection;
  readonly weekStart: Weekday;
  /** Every group in access.yaml. Together they see every member in the model. */
  readonly groups: readonly string[];
  /** The scopes among them. A member that only a scope shows never stops an app being shared. */
  readonly scopes?: readonly string[];
  /** The scopes each group carries, which everyone in the group holds. */
  readonly carried?: ReadonlyMap<string, readonly string[]>;
}

/** Checks every app in the repo. Apps with their own problems skip the Cube checks. */
export async function validateApps(repo: Repo): Promise<FileReport[]> {
  const lookup = lookupFor(repo.cube);
  return reportEach(await listAppIds(repo.repoDir), appFile, async (id) => {
    const checked = await readApp(repo.repoDir, id, repo.weekStart);
    return checked?.ok === true ? cubeProblems(checked.app, repo, lookup) : checked?.problems;
  });
}

/** Each file's report, from its problems: none when `problemsOf` finds the file missing. */
export async function reportEach(
  ids: readonly string[],
  file: (id: string) => string,
  problemsOf: (id: string) => Promise<readonly string[] | undefined>,
): Promise<FileReport[]> {
  return Promise.all(
    ids.map(async (id) => ({ file: file(id), problems: (await problemsOf(id)) ?? [] })),
  );
}

/** One app's checks that need Cube, as `dipper validate` runs them, for an app about to publish. */
export async function appCubeProblems(app: App, repo: Repo): Promise<string[]> {
  return cubeProblems(app, repo, lookupFor(repo.cube));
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

/** Loads each set of groups' members once. */
export function membersFor(cube: CubeConnection): (groups: readonly string[]) => Promise<Members> {
  const loaded = new Map<string, Promise<Members>>();
  return async (groups) => {
    const key = groups.join(",");
    const members = loaded.get(key) ?? loadMembers(cube, groups);
    loaded.set(key, members);
    return members;
  };
}

async function cubeProblems(app: App, repo: Repo, lookup: Lookup): Promise<string[]> {
  const { members } = lookup;
  const [model, reach] = await Promise.all([members(repo.groups), readModelReach(repo.repoDir)]);
  const used = membersOf(app);
  const missing = used.filter((member) => !model.has(member));
  const problems = missing.map((member) => `${member} isn't in the Cube model.`);
  const shared = await sharingProblems(app, { ...repo, model, members });
  const segments = await notSegments(app, model, async () => lookup.segments(repo.groups));
  return [
    ...problems,
    ...shared,
    ...segments,
    ...weekProblems(app, model, repo.weekStart),
    ...minuteProblems(app, model),
    ...multiFactProblems(app, model, reach),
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
          .map((member) => ({ name, member })),
  );
  if (listed.length === 0) {
    return [];
  }
  const segments = await segmentsOf();
  return listed
    .filter(({ member }) => !segments.has(member))
    .map(
      ({ name, member }) => `Dataset ${name} lists ${member} in segments, and it isn't a segment.`,
    );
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

function datasetQueryParts(dataset: CubeDataset): QueryParts {
  return {
    measures: dataset.measures,
    dimensions: dataset.dimensions,
    segments: dataset.segments,
    timeDimensions: dataset.timeDimension === undefined ? [] : [dataset.timeDimension],
    filters: dataset.filters,
    order: dataset.order,
  };
}

function multiFactProblems(app: App, model: Members, reach: ModelReach): string[] {
  if (reach.views.size === 0 && reach.cubes.size === 0) {
    return [];
  }
  const visible = visibleFromMembers(model, reach);
  return Object.entries(app.datasets ?? {}).flatMap(([name, dataset]) => {
    if (isDerived(dataset)) {
      return [];
    }
    return incompatibleSplitProblems(datasetQueryParts(dataset), visible, reach).map(
      (problem) => `Dataset ${name}: ${problem}`,
    );
  });
}

/** The groups the app is shared with: everyone for a workspace app. */
function sharedWith(app: App): readonly string[] {
  return app.access?.visibility === "workspace" ? ["everyone"] : (app.access?.groups ?? []);
}

interface Sharing {
  /** The model as every group and scope together sees it. */
  readonly model: Members;
  readonly members: (groups: readonly string[]) => Promise<Members>;
  readonly scopes?: readonly string[];
  readonly carried?: ReadonlyMap<string, readonly string[]>;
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
  const used = membersOf(app).filter((member) => model.has(member));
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
 * One problem for each group the app is shared with that can't see a member the app uses, even
 * with every scope. A member only a scope shows is no problem: the group opens the app, and the
 * people in it who lack the scope see "Restricted" in its place (concept/access.md).
 */
async function sharingProblems(app: App, sharing: Sharing): Promise<string[]> {
  const workspace = app.access?.visibility === "workspace";
  return (await hiddenFrom(app, sharing))
    .filter(({ closed }) => closed.length > 0)
    .map(({ group, closed }) => sharedTooWidely(group, closed, workspace));
}

async function sharingOf(
  app: App,
  cube: CubeConnection,
  names: AccessNames,
): Promise<Sharing | undefined> {
  if (sharedWith(app).length === 0 || membersOf(app).length === 0) {
    return undefined;
  }
  const members = membersFor(cube);
  return { ...names, model: await members(names.groups), members };
}

/**
 * Why the app's `access` is wider than its datasets allow, if it is, so an app can't be shared
 * with a group that would see only "Restricted" boxes whatever scopes its people hold
 * (concept/access.md). Asks Cube nothing for an app shared with no one.
 */
export async function accessProblems(
  app: App,
  cube: CubeConnection,
  names: AccessNames,
): Promise<string[]> {
  const sharing = await sharingOf(app, cube, names);
  return sharing === undefined ? [] : sharingProblems(app, sharing);
}

/**
 * What the people the app is shared with see as "Restricted" unless they hold a scope: one line
 * for each group that has such members.
 */
export async function restrictedNotes(
  app: App,
  cube: CubeConnection,
  names: AccessNames,
): Promise<string[]> {
  const sharing = await sharingOf(app, cube, names);
  if (sharing === undefined) {
    return [];
  }
  const workspace = app.access?.visibility === "workspace";
  return (await hiddenFrom(app, sharing))
    .filter(({ scoped }) => scoped.length > 0)
    .map(({ group, scoped }) => restrictedFor(group, scoped, workspace));
}

function restrictedFor(group: string, scoped: readonly string[], workspace: boolean): string {
  const who = workspace ? "People" : `People in ${group}`;
  return `${who} who don't hold the scope that shows ${scoped.join(", ")} see "Restricted" in its place.`;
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
function membersOf(app: App): string[] {
  const fromDatasets = Object.values(app.datasets ?? {}).flatMap(datasetMembers);
  for (const sheet of app.workbook?.sheets ?? []) {
    if (sheet.kind === "warehouse") {
      fromDatasets.push(...datasetMembers(sheet.source.dataset));
    }
  }
  const fromInputs = Object.values(app.inputs ?? {}).flatMap((input) =>
    input.type === "select" && !Array.isArray(input.options) ? [input.options.dimension] : [],
  );
  return [...new Set([...fromDatasets, ...fromInputs])];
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
