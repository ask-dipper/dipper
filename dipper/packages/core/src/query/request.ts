// Assembles the Cube adapter request from the command context.
import { policyNamesOf } from "../access/access.ts";
import { modelGroups } from "../cube/request.ts";
import { readModelReach } from "../model/view-reach.ts";
import type { Context } from "../command.ts";
import type { LoadRequest } from "../cube/client.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { ACCEPTED, acceptedIn } from "../past-limit.ts";

/** A query with the person's groups and scopes, in the client's time zone, stopped with the caller. */
export function requestFor(context: Context, query: CubeQuery): LoadRequest {
  return {
    query,
    groups: policyNamesOf(context.person),
    timezone: context.timezone,
    signal: context.signal,
    ...(acceptedIn(context) ? { timeoutMs: ACCEPTED.queryMs } : {}),
    readJoinReach: async () => readModelReach(context.repoDir, context.modelEdits),
    modelGroups: async () => modelGroups(context.repoDir),
  };
}
