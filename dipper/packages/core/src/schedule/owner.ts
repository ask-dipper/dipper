// The context an alert's check runs in when nobody is signed in (concept/alerts.md#access): its
// owner's, with their role and groups as access.yaml has them now.
import { accessLists } from "../access/file.ts";
import type { Context } from "../command.ts";
import type { Config } from "../config.ts";
import { contextFor } from "../context.ts";
import type { CommandStores } from "../store-types.ts";

/**
 * The owner's context, or undefined when access.yaml no longer lists them. No surface fits a
 * scheduled check, which runs no command, so it carries the CLI's.
 */
export async function ownerContext(
  config: Config,
  owner: string,
  stores: CommandStores,
): Promise<Context | undefined> {
  if (!(await accessLists(config.repoDir, owner))) {
    return undefined;
  }
  return contextFor(config, owner, { name: "cli", via: "process", scope: "write" }, { stores });
}
