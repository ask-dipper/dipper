// `dipper validate` and workspace.validate: checks the client repo's files before they are committed
// or loaded. Each kind of file has its own module of checks: apps, hubs, the theme file and colors.yaml, terms,
// mcp.yaml, skills, functions, shared components, and the Cube model's dates.
import { accessNames, DIPPER_GROUP, type Person } from "./access/access.ts";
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
import { oldBrandContextFile } from "./brand-context.ts";
import { EVENTS_FILE, hasOldEventsFile } from "./events/file.ts";
import { validateComponents } from "./apps/components/shared.ts";
import { validateFunctions } from "./functions/validate.ts";
import { validateSkills } from "./skills/repo.ts";
import {
  checkTerms,
  clashesWithCubeModel,
  reportsFor,
  termFile,
  type TermsFolder,
} from "./terms/file.ts";
import { validateTheme } from "./theme/load.ts";

/**
 * Report each check in order. A file with warnings alone passes. It takes the repo and the Cube it
 * checks, from the config for `dipper validate` or from a request's context for workspace.validate.
 */
export async function validateRepo(
  config: Pick<Context, "repoDir" | "cube" | "events"> & Partial<Pick<Context, "person">>,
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
  const reports = await Promise.all([
    validateApps(repo),
    validateHubs(repo),
    validateTheme(config.repoDir, client.theme),
    validateTerms(repo, config.person),
    oldEventsReport(config.repoDir),
    validateMcp(config.repoDir),
    oldBrandContextReport(config.repoDir),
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

/** Says that an older Dipper's events.yaml changes nothing, so nobody edits it in vain. */
async function oldEventsReport(repoDir: string): Promise<FileReport[]> {
  return (await hasOldEventsFile(repoDir))
    ? [
        {
          file: EVENTS_FILE,
          problems: [],
          warnings: [
            "Dipper keeps events in its database now and copied this file there once. Change them with event.publish and event.remove, and delete this file.",
          ],
        },
      ]
    : [];
}

async function validateMcp(repoDir: string): Promise<FileReport[]> {
  const checked = await checkRepoFile(repoDir, MCP_FILE, parseMcpFile);
  return checked === undefined
    ? []
    : [{ file: MCP_FILE, problems: "problems" in checked ? checked.problems : [] }];
}

/** Says that an older Dipper's context.md changes nothing, so nobody edits it in vain or loses it. */
async function oldBrandContextReport(repoDir: string): Promise<FileReport[]> {
  return (await oldBrandContextFile(repoDir)) === undefined
    ? []
    : [
        {
          file: "context.md",
          problems: [],
          warnings: [
            "Dipper no longer reads this file. Updating the database copies it once into a published note. Check that the note is there and says what you need before you delete this file.",
          ],
        },
      ];
}

/**
 * Checks each term, then warns about each of its names a metric or dimension also has. Every group
 * in access.yaml together sees every member in the model. For a person, it names only the terms
 * they may read. `dipper validate` has none: whoever runs it holds the files.
 */
async function validateTerms(repo: Repo, person?: Person): Promise<FileReport[]> {
  const folder = await checkTerms(repo.repoDir);
  const reports = await withClashes(repo, folder);
  return person === undefined ? reports : reportsFor(reports, folder.terms, person);
}

async function withClashes(
  { cube, groups }: Repo,
  { terms, reports }: TermsFolder,
): Promise<FileReport[]> {
  if (terms.length === 0 || reports.some(({ problems }) => problems.length > 0)) {
    return [...reports];
  }
  const members = definitionsOf(await loadMeta(cube, groups));
  const byFile = new Map(terms.map((term) => [termFile(term.id), term]));
  return reports.map((report) => {
    const term = byFile.get(report.file);
    const warnings = term === undefined ? [] : clashesWithCubeModel([term], members);
    return warnings.length === 0 ? report : { ...report, warnings };
  });
}
