// `dipper validate`: checks the client repo's files before they are committed or loaded. Each
// kind of file has its own module of checks: apps, hubs, the theme file and colors.yaml, terms.yml,
// events.yaml, context.md, skills, and the Cube model's dates.
import { accessNames, DIPPER_GROUP } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { validateApps } from "../apps/validate.ts";
import { validateHubs } from "../hubs/validate.ts";
import { calendarWarnings } from "../cubes/calendar-check.ts";
import { dayWarnings } from "../cubes/day-check.ts";
import { viewReports } from "../model/view-check.ts";
import { homeMetricProblems } from "../home/tile.ts";
import { definitionsOf } from "../cube/definitions.ts";
import type { Config } from "../config.ts";
import { readClientConfig } from "../context.ts";
import { loadMeta } from "../cube/client.ts";
import type { FileReport } from "./files.ts";
import { brandContextWarnings, CONTEXT_FILE, readBrandContext } from "./brand-context.ts";
import { scopeProblems } from "../events/scope.ts";
import { checkEventsFile, EVENTS_FILE, unknownGroups } from "../events/file.ts";
import { validateSkills } from "../skills/repo.ts";
import { checkTermsFile, clashesWithCubeModel, TERMS_FILE } from "../terms/file.ts";
import { validateTheme } from "../theme/load.ts";

/** One report per file checked. A file passes when its report lists no problems. */
export async function validateRepo(config: Config): Promise<FileReport[]> {
  const [access, client] = await Promise.all([
    readAccessFile(config.repoDir),
    readClientConfig(config.repoDir),
  ]);
  const names = accessNames(access);
  const { groups } = names;
  const repo = {
    repoDir: config.repoDir,
    cube: config.cube,
    weekStart: client.weekStart,
    ...names,
  };
  const zone = { timezone: client.timezone, warehouse: config.cube.warehouse };
  const [apps, hubs, theme, terms, events, brand, skills, days, calendar, views] =
    await Promise.all([
      validateApps(repo),
      validateHubs(repo),
      validateTheme(config.repoDir, client.theme),
      validateTerms(config, groups),
      validateEvents(config, groups, client.timezone),
      validateBrandContext(config.repoDir),
      validateSkills(config.repoDir, groups),
      dayWarnings(config.repoDir, zone),
      calendarWarnings(config.repoDir, zone),
      viewReports(config.repoDir),
    ]);
  const home = await validateHome(config, groups, client.homeMetrics);
  return [
    ...apps,
    ...hubs,
    ...theme,
    ...terms,
    ...events,
    ...brand,
    ...skills,
    ...days,
    ...calendar,
    ...views,
    ...home,
  ];
}

/**
 * Checks that each metric dipper.config.yaml names for Home can be on Home, against the model as
 * every group together sees it. A client that names none has nothing to check.
 */
async function validateHome(
  config: Config,
  groups: readonly string[],
  names: readonly string[],
): Promise<FileReport[]> {
  if (names.length === 0) {
    return [];
  }
  const meta = await loadMeta(config.cube, [...groups, DIPPER_GROUP]);
  return [{ file: "dipper.config.yaml", problems: homeMetricProblems(meta, names) }];
}

/**
 * Checks events.yaml, then that each group an event names is in access.yaml and each scope names
 * a dimension and values the model has, as every group together sees it.
 */
async function validateEvents(
  config: Config,
  groups: readonly string[],
  timezone: string,
): Promise<FileReport[]> {
  const checked = await checkEventsFile(config.repoDir);
  if (checked === undefined) {
    return [];
  }
  if ("problems" in checked) {
    return [{ file: EVENTS_FILE, problems: checked.problems }];
  }
  const everyGroup = [...groups, DIPPER_GROUP];
  const problems = [
    ...unknownGroups(checked.value, groups),
    ...(await scopeProblems(checked.value, config.cube, {
      groups: everyGroup,
      timezone,
      modelGroups: async () => Promise.resolve(everyGroup),
    })),
  ];
  return [{ file: EVENTS_FILE, problems }];
}

/** Warns about numbers Dipper can calculate in context.md, and about its length. */
async function validateBrandContext(repoDir: string): Promise<FileReport[]> {
  const text = await readBrandContext(repoDir);
  if (text === undefined) {
    return [];
  }
  const warnings = brandContextWarnings(text);
  return [{ file: CONTEXT_FILE, problems: [], ...(warnings.length === 0 ? {} : { warnings }) }];
}

/**
 * Checks terms.yml, then warns about each term name a metric or dimension also has. Every group in
 * access.yaml together sees every member in the model.
 */
async function validateTerms(config: Config, groups: readonly string[]): Promise<FileReport[]> {
  const checked = await checkTermsFile(config.repoDir);
  if (checked === undefined) {
    return [];
  }
  if ("problems" in checked) {
    return [{ file: TERMS_FILE, problems: checked.problems }];
  }
  if (checked.value.length === 0) {
    return [{ file: TERMS_FILE, problems: [] }];
  }
  const members = definitionsOf(await loadMeta(config.cube, groups));
  const warnings = clashesWithCubeModel(checked.value, members);
  return [{ file: TERMS_FILE, problems: [], ...(warnings.length === 0 ? {} : { warnings }) }];
}
