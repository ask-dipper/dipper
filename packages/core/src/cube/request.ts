// The Cube request a command sends for the person calling it.
import { DIPPER_GROUP, listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import type { LoadRequest } from "./client.ts";
import type { CubeQuery } from "./schema.ts";

/** A query in the person's groups and the client's time zone, stopped when the caller stops. */
export function requestFor(context: Context, query: CubeQuery): LoadRequest {
  return {
    query,
    groups: context.person.groups,
    timezone: context.timezone,
    signal: context.signal,
    repoDir: context.repoDir,
    modelGroups: async () => modelGroups(context.repoDir),
  };
}

/** Every group in access.yaml, and Dipper's own. Together they see the whole model. */
export async function modelGroups(repoDir: string): Promise<string[]> {
  return [...listGroups(await readAccessFile(repoDir)), DIPPER_GROUP];
}
