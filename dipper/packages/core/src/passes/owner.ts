// The context scheduled work runs in when nobody is signed in (concept/alerts.md#access): its
// owner's, with their role and groups as access.yaml has them now.
import { activityOrigin } from "../usage/activity.ts";
import { accessLists } from "../access/file.ts";
import type { Context } from "../command.ts";
import type { Config } from "../config.ts";
import { contextFor, type ContextOptions } from "../context.ts";

/**
 * The owner's context, or undefined when access.yaml no longer lists them. Its surface is the
 * schedule's, so what Dipper does by itself is never recorded as the person using the CLI.
 */
export async function ownerContext(
  config: Config,
  owner: string,
  options: Pick<ContextOptions, "stores" | "connections" | "mcp">,
): Promise<Context | undefined> {
  if (!(await accessLists(config.repoDir, owner))) {
    return undefined;
  }
  const context = await contextFor(config, owner, { name: "schedule" }, options);
  return {
    ...context,
    activity: activityOrigin({ trigger: "schedule", executor: "scheduler", initiator: null }),
  };
}
