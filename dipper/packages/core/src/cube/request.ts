// Cube reads as the person making the request, or across the whole model when checking definitions.
import { modelAccess, policyNamesOf, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import {
  cubeCouldNotRun,
  loadMembers,
  loadMeta,
  type CubeConnection,
  type Members,
  type Meta,
} from "./client.ts";

/** How Cube starts what it says of a model it can't compile. */
const COMPILE_ERRORS = "Compile errors";

/** Share metadata within this request only. The client keys it by draft and audience. */
export function cubeForRequest(cube: CubeConnection): CubeConnection {
  return { ...cube, metas: new Map() };
}

/** Standalone checks get a local cache. Checks within one request share its existing reads. */
export function membersFor(cube: CubeConnection): (groups: readonly string[]) => Promise<Members> {
  const request = cube.metas === undefined ? cubeForRequest(cube) : cube;
  return async (groups) => loadMembers(request, groups);
}

/** Only the definitions this person's groups and scopes let them query, on this request. */
export async function visibleMeta({
  cube,
  person,
  signal,
}: {
  readonly cube: CubeConnection;
  readonly person: Person;
  readonly signal?: AbortSignal | undefined;
}): Promise<Meta> {
  return loadMeta(cube, policyNamesOf(person), signal);
}

/**
 * Whether Cube answers that it can't compile the model. Any other failure, such as a Cube that
 * isn't there, is left for the check that needs Cube to report.
 */
export async function refusesModel(
  cube: CubeConnection,
  groups: readonly string[],
): Promise<boolean> {
  try {
    await loadMeta(cube, groups);
    return false;
  } catch (error) {
    return (
      cubeCouldNotRun(error, 500) &&
      error instanceof Error &&
      error.message.includes(COMPILE_ERRORS)
    );
  }
}

/** Every group and scope in access.yaml, and Dipper's own group. Together they see the whole model. */
export async function modelGroups(repoDir: string): Promise<string[]> {
  return policyNamesOf(modelAccess(await readAccessFile(repoDir)));
}
