// `dipper validate` and workspace.validate: checks the client repo's files before they are committed
// or loaded. Each kind of file has its own module of checks: apps, hubs, the theme file and colors.yaml, terms.yml,
// events.yaml, mcp.yaml, context.md, skills, functions, shared components, and the Cube model's dates.
import { accessNames, checkedAccess, DIPPER_GROUP } from "./access/access.ts";
import { readAccessFile } from "./access/file.ts";
import { storedAccessIds } from "./access/subjects.ts";
import { storedAppIds } from "./apps/subjects.ts";
import { validateApps } from "./apps/validate.ts";
import { ifRefused } from "./errors.ts";
import { readClientYaml } from "./loads/current.ts";
import { readableModel } from "./model/model.ts";
import { storedMemberIds } from "./model/subjects.ts";
import { cubeFileReports, identityReports } from "./repo/subject-check.ts";
import { storedSourceIds } from "./sources/subjects.ts";
import { validateHubs } from "./hubs/validate.ts";
import { dateWarnings } from "./cubes/date-check.ts";
import { preAggregationReports } from "./cubes/pre-aggregations.ts";
import { viewReports } from "./model/view-check.ts";
import { homeMetricProblems } from "./home/tile.ts";
import { definitionsOf } from "./cube/definitions.ts";
import type { Context } from "./command.ts";
import { readClientConfig } from "./client-config/file.ts";
import { loadMeta } from "./cube/client.ts";
import { cubeForRequest } from "./cube/request.ts";
import { MCP_FILE, parseMcpFile } from "./mcp/file.ts";
import { checkRepoFile, type FileReport } from "./repo/files.ts";
import type { Repo } from "./repo-validation.ts";
import { brandContextWarnings, CONTEXT_FILE, readBrandContext } from "./brand-context.ts";
import { scopeProblems } from "./events/scope.ts";
import { checkEventsFile, EVENTS_FILE, unknownGroups } from "./events/file.ts";
import { validateComponents } from "./apps/components/shared.ts";
import { validateFunctions } from "./functions/validate.ts";
import { validateSkills } from "./skills/repo.ts";
import { checkTermsFile, clashesWithCubeModel, TERMS_FILE } from "./terms/file.ts";
import { validateTheme } from "./theme/load.ts";

/**
 * Report each check in order. A file with warnings alone passes. It takes the repo and the Cube it
 * checks, from the config for `dipper validate` or from a request's context for workspace.validate.
 */
export async function validateRepo(
  config: Pick<Context, "repoDir" | "cube" | "events">,
): Promise<FileReport[]> {
  const [access, client] = await Promise.all([
    readAccessFile(config.repoDir),
    readClientConfig(config.repoDir),
  ]);
  const repo = {
    repoDir: config.repoDir,
    cube: cubeForRequest(config.cube),
    weekStart: client.weekStart,
    ...accessNames(access),
  };
  const zone = { timezone: client.timezone, warehouse: config.cube.warehouse };
  const { workspaceId } = checkedAccess(access).file;
  const eventsInDb =
    workspaceId !== undefined &&
    config.events !== undefined &&
    (await config.events.authority(workspaceId, "events")) !== undefined;
  const briefInDb =
    workspaceId !== undefined &&
    config.events !== undefined &&
    (await config.events.authority(workspaceId, "brief")) !== undefined;
  const reports = await Promise.all([
    validateApps(repo),
    validateHubs(repo),
    validateTheme(config.repoDir, client.theme),
    validateTerms(repo),
    validateEvents(repo, client.timezone, eventsInDb),
    validateMcp(config.repoDir),
    validateBrandContext(config.repoDir, briefInDb),
    validateSkills(config.repoDir, repo.groups),
    validateFunctions(config.repoDir),
    validateComponents(config.repoDir),
    dateWarnings(config.repoDir, zone),
    preAggregationReports(config.repoDir),
    // validateIdentities reports a cube file Dipper can't read, and no view can be checked beside it.
    viewReports(config.repoDir).catch(ifRefused<FileReport[]>([], "invalid_file")),
    validateIdentities(config.repoDir, access),
  ]);
  const home = await validateHome(repo, client.homeMetrics);
  return [...reports.flat(), ...home];
}

/** Each cube file Dipper can't read, then each file that holds a damaged or repeated permanent ID. */
async function validateIdentities(repoDir: string, access: string): Promise<FileReport[]> {
  const [apps, { model, unreadable }, clientYaml] = await Promise.all([
    storedAppIds(repoDir),
    readableModel(repoDir),
    readClientYaml({ repoDir }),
  ]);
  const sources = clientYaml === undefined ? [] : storedSourceIds(clientYaml);
  return [
    ...cubeFileReports(unreadable),
    ...identityReports([
      ...storedAccessIds(access),
      ...apps,
      ...storedMemberIds(model),
      ...sources,
    ]),
  ];
}

/**
 * Checks that each metric dipper.config.yaml names for Home can be on Home, against the model as
 * every group together sees it. A client that names none has nothing to check.
 */
async function validateHome(
  { cube, groups }: Repo,
  names: readonly string[],
): Promise<FileReport[]> {
  if (names.length === 0) {
    return [];
  }
  const meta = await loadMeta(cube, [...groups, DIPPER_GROUP]);
  return [{ file: "dipper.config.yaml", problems: homeMetricProblems(meta, names) }];
}

/**
 * Checks events.yaml, then that each group an event names is in access.yaml and each scope names
 * a dimension and values the model has, as every group together sees it.
 */
async function validateEvents(
  { repoDir, cube, groups }: Repo,
  timezone: string,
  eventsInDb: boolean,
): Promise<FileReport[]> {
  const checked = await checkEventsFile(repoDir);
  if (checked === undefined) {
    return [];
  }
  if (eventsInDb) {
    return [
      {
        file: EVENTS_FILE,
        problems: [
          "events.yaml still exists after events were imported into the database. Run event.import with confirm: true to remove the leftover file.",
        ],
      },
    ];
  }
  if ("problems" in checked) {
    return [{ file: EVENTS_FILE, problems: checked.problems }];
  }
  const everyGroup = [...groups, DIPPER_GROUP];
  const problems = [
    ...unknownGroups(checked.value, groups),
    ...(await scopeProblems(checked.value, cube, {
      groups: everyGroup,
      timezone,
      modelGroups: async () => Promise.resolve(everyGroup),
    })),
  ];
  return [{ file: EVENTS_FILE, problems }];
}

async function validateMcp(repoDir: string): Promise<FileReport[]> {
  const checked = await checkRepoFile(repoDir, MCP_FILE, parseMcpFile);
  return checked === undefined
    ? []
    : [{ file: MCP_FILE, problems: "problems" in checked ? checked.problems : [] }];
}

/** Warns about numbers Dipper can calculate in context.md, and about its length. */
async function validateBrandContext(repoDir: string, briefInDb: boolean): Promise<FileReport[]> {
  const text = await readBrandContext(repoDir);
  if (text === undefined) {
    return [];
  }
  if (briefInDb) {
    return [
      {
        file: CONTEXT_FILE,
        problems: [
          "context.md still exists after the company brief was imported into notes. Run context.import with confirm: true to remove the leftover file.",
        ],
      },
    ];
  }
  const warnings = brandContextWarnings(text);
  return [{ file: CONTEXT_FILE, problems: [], ...(warnings.length === 0 ? {} : { warnings }) }];
}

/**
 * Checks terms.yml, then warns about each term name a metric or dimension also has. Every group in
 * access.yaml together sees every member in the model.
 */
async function validateTerms({ repoDir, cube, groups }: Repo): Promise<FileReport[]> {
  const checked = await checkTermsFile(repoDir);
  if (checked === undefined) {
    return [];
  }
  if ("problems" in checked) {
    return [{ file: TERMS_FILE, problems: checked.problems }];
  }
  if (checked.value.length === 0) {
    return [{ file: TERMS_FILE, problems: [] }];
  }
  const members = definitionsOf(await loadMeta(cube, groups));
  const warnings = clashesWithCubeModel(checked.value, members);
  return [{ file: TERMS_FILE, problems: [], ...(warnings.length === 0 ? {} : { warnings }) }];
}
