// Whether this workspace can put a refresh rule to work, as the running stack says it, never as a
// version number implies (concept/data-stack.md#refresh-rules).
import type { Context } from "../command.ts";
import type { BuildRuns } from "../dagster/reads.ts";
import { ifRefused } from "../errors.ts";
import { DAY_MS } from "../schedule/local-time.ts";
import type { Activation, RefreshRule } from "./refresh-schema.ts";
import { isAutomatic } from "./refresh-words.ts";
import { rulesHeld } from "./refresh-yaml.ts";

/** How far back to look for the builds that say how a model is stored and where it stands. */
const BUILDS_MS = 7 * DAY_MS;

/** What the running stack says of rules. */
export interface Stack {
  /** The rules it holds models to. "none" when it can't hold any, "unread" when nobody could ask. */
  readonly held: ReadonlyMap<string, RefreshRule> | "none" | "unread";
  readonly builds: BuildRuns | undefined;
}

async function readHeld({ dagster, signal }: Context): Promise<Stack["held"]> {
  if (dagster === undefined) {
    return "unread";
  }
  const read = dagster
    .heldRules(signal)
    .then((rules) => (rules === undefined ? "none" : rulesHeld(rules)));
  return read.catch(ifRefused("unread" as const, "upstream", "invalid_file"));
}

export async function readStack(context: Context): Promise<Stack> {
  const now = context.now().getTime();
  const window = {
    since: new Date(now - BUILDS_MS).toISOString(),
    until: new Date(now).toISOString(),
  };
  const [held, builds] = await Promise.all([
    readHeld(context),
    context.dagster?.builds(window, context.signal).catch(ifRefused(undefined, "upstream")),
  ]);
  return { held, builds };
}

const no = (reason: string): Activation => ({ available: false, reason });

/** Whether the rule can be saved here. Going back to Automatic needs nothing of the stack. */
export function activationOf({ held, builds }: Stack, rule: RefreshRule): Activation {
  if (Object.keys(rule).length === 0) {
    return { available: true };
  }
  if (held === "unread") {
    return no(
      "Dagster didn't answer which rules it holds models to. Reconnect it, then try again.",
    );
  }
  if (held === "none") {
    return no(
      "The Dipper Connectors running here can't hold a model to a rule, so this is only a preview. Update it, then save.",
    );
  }
  if (isAutomatic(rule)) {
    return { available: true };
  }
  const said = [...(builds?.runs ?? []), builds?.before]
    .map((run) => run?.report?.cannot_wait)
    .find((cannot) => cannot !== undefined);
  if (said === undefined) {
    return no(
      "No recent build says whether this project's models can wait. Start dbt_build once with load.start, then try again.",
    );
  }
  return said === null
    ? { available: true }
    : no(
        `This project's models can't wait yet. ${said} Then build the project once and try again.`,
      );
}
