// Assembles the Cube adapter request from the command context.
import { modelGroups } from "../cube/request.ts";
import { readModelReach } from "../model/view-reach.ts";
import type { Context } from "../command.ts";
import type { LoadRequest } from "../cube/client.ts";
import type { CubeQuery } from "../cube/schema.ts";

/** A query in the person's groups and the client's time zone, stopped when the caller stops. */
export function requestFor(context: Context, query: CubeQuery): LoadRequest {
  return {
    query,
    groups: context.person.groups,
    timezone: context.timezone,
    signal: context.signal,
    readJoinReach: async () => readModelReach(context.repoDir),
    modelGroups: async () => modelGroups(context.repoDir),
  };
}
