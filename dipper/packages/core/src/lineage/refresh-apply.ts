// Saves one model's refresh rule exactly as it was previewed: one commit to client.yaml, one reload,
// and a check that the running stack holds the rule. When it doesn't, client.yaml goes back
// (concept/data-stack.md#refresh-rules). It starts no build and changes no schedule or model.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { loadsOf } from "../loads/guard.ts";
import { reloadAll } from "../loads/reload.ts";
import type { LoadRunner, Reloaded } from "../loads/runner.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import { refreshPreview } from "./refresh-preview.ts";
import type { RefreshApplied, RefreshPreview, RefreshRule } from "./refresh-schema.ts";
import { isSameRule, rulesHeld, rulesIn, withRule } from "./refresh-yaml.ts";

export interface Reviewed {
  readonly model: string;
  readonly rule: RefreshRule;
  /** The version of the preview the person saw. */
  readonly version: string;
}

/** Refuses anything but what the person saw, on a stack that can hold it. */
function mustHold({ version, findings, ok, activation }: RefreshPreview, seen: string): void {
  if (!activation.available) {
    throw new CommandError("not_set_up", activation.reason ?? "This rule can't be saved here.");
  }
  if (version !== seen) {
    throw new CommandError(
      "conflict",
      "Something this rule depends on changed since the preview: client.yaml, a schedule, the lineage or the running stack. Preview it again.",
    );
  }
  if (!ok) {
    const blockers = findings.filter(({ level }) => level === "blocker");
    throw new CommandError("invalid_input", blockers.map(({ text }) => text).join(" "));
  }
}

/** Reloads the code location that builds models, or all of them when none lists the build. */
async function reloadBuild(runner: LoadRunner): Promise<Reloaded> {
  const [build] = await runner.list(undefined, DBT_BUILD_JOB);
  return build === undefined
    ? reloadAll(runner, () => true)
    : runner.reload({ location: build.location, settled: () => true });
}

/**
 * Whether the running stack holds the model to exactly this rule. One that says nothing of rules
 * holds no model back, which is what Automatic asks for.
 */
async function isHeld({ dagster }: Context, model: string, rule: RefreshRule): Promise<boolean> {
  const entries = await dagster?.heldRules();
  return entries === undefined
    ? Object.keys(rule).length === 0
    : isSameRule(rulesHeld(entries).get(model) ?? {}, rule);
}

export async function applyRefreshRule(
  context: Context,
  { model, rule, version }: Reviewed,
): Promise<RefreshApplied> {
  loadsOf(context);
  let preview: RefreshPreview | undefined;
  const applied = await changeLoadConfiguration(
    context,
    async (before) => {
      // Worked out again under the lock, so nothing it rests on can change before the commit.
      preview = await refreshPreview(context, model, rule);
      mustHold(preview, version);
      const { name, changes, after } = preview;
      if (before === undefined) {
        throw new CommandError("not_found", "The client repo has no client.yaml.");
      }
      if (!changes) {
        return { text: before, message: "", result: undefined };
      }
      const old = rulesIn(before).get(name) ?? {};
      return {
        text: withRule(before, name, rule),
        message: `Refresh ${name}: ${after}`,
        requireClean: true,
        result: {
          undo: (now) => (now === undefined ? now : withRule(now, name, old)),
          message: `Put the refresh rule of ${name} back: the running stack didn't take the change`,
          reload: reloadBuild,
          restored: `Dipper put the rule of ${name} back as it was.`,
        },
      };
    },
    async (runner) => {
      if (preview === undefined) {
        return { reason: "no preview" };
      }
      const { node, name, changes, before, after, next } = preview;
      const done = { node, name, changed: changes, before, after, next };
      if (!changes && (await isHeld(context, name, rule))) {
        return { result: done };
      }
      const reloaded = await reloadBuild(runner);
      if (!reloaded.ok) {
        return { reason: reloaded.reason };
      }
      return (await isHeld(context, name, rule))
        ? { result: done }
        : { reason: "that it loaded client.yaml without holding the model to this rule." };
    },
    `The rule for ${model} isn't in use`,
  );
  if (applied === undefined) {
    throw new CommandError("not_set_up", "There is no Dagster here to hold the model to a rule.");
  }
  return applied;
}
