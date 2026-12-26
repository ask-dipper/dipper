// Turning a preset on: its block goes into client.yaml, committed as the person, and Dagster loads
// its code locations again until the source's load is there. If Dagster refuses the block, Dipper
// takes it out and checks whether Dagster can reload (concept/connectors.md#the-standard-library).
import { isDeepStrictEqual } from "node:util";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { mustHoldNothing } from "./change-settings.ts";
import { keyStatus } from "./keys.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { loadOnceReloaded, reloadUntilGone, type FindLoad } from "../loads/reload.ts";
import {
  blockOf,
  blockText,
  checkBlock,
  clientBlocks,
  withoutSource,
  withSource,
  type ClientBlocks,
  type Turning,
} from "../toolkit/client-yaml.ts";
import { readStaging } from "../toolkit/library.ts";
import type { AddedSource, KeyStatus } from "./schemas.ts";
import { readClientYaml } from "../loads/current.ts";
import { sourceLoads, unchanged } from "../loads/load-owner.ts";
import type { Placement } from "../toolkit/placement.ts";
import { sourcesOf } from "./setup.ts";

/** Used before validating schedule settings and again when committing the change. */
async function requiredKey(context: Context, placement: Placement): Promise<KeyStatus> {
  const key = await keyStatus(sourcesOf(context).settingsDir, placement.file);
  if (!key.set) {
    throw new CommandError(
      "invalid_input",
      `${placement.label}'s key isn't set: source.key.form shows the person its form. Dagster can't load a source without it.`,
    );
  }
  return key;
}

function verifyAddition(
  context: Context,
  placement: Placement,
  blocks: ClientBlocks,
  complete: FindLoad,
) {
  const { label } = placement;
  // A removed source can leave its tables behind. Even omitting the setting
  // could switch a retained update history back to conversions.
  const selection = "load_updated_profiles";
  const checkProfiles = placement.preset.settings.includes(selection);
  if (checkProfiles && (context.loads === undefined || context.cubeDrafts === undefined)) {
    throw new CommandError(
      "not_set_up",
      `Dipper needs Dagster and Cube drafts to check that ${label} has no retained data before choosing which profiles to load.`,
    );
  }
  const { signal: _signal, ...finish } = context;
  return async (runner: LoadRunner) => {
    const outcome = await loadOnceReloaded(runner, complete);
    if (checkProfiles && "result" in outcome) {
      // Only the reloaded job identifies the dataset. Failures here must
      // restore the old block even if the caller disconnected.
      try {
        await mustHoldNothing(finish, { placement, label, blocks, load: outcome.result.name }, [
          selection,
        ]);
      } catch (error) {
        if (error instanceof CommandError) {
          throw error;
        }
        throw new CommandError("upstream", `Couldn't verify that ${label} has no retained data.`, {
          cause: error,
        });
      }
    }
    return outcome;
  };
}

/**
 * Adds the block to client.yaml and has Dagster load it. The key must be set first: Dagster refuses
 * to load a source client.yaml turns on without its settings file, and every other load with it.
 */
export async function addSource(
  context: Context,
  placement: Placement,
  input: Turning,
): Promise<AddedSource> {
  const { path, label } = placement;
  const key = await requiredKey(context, placement);
  const block = blockOf(placement.preset, input);
  checkBlock(placement, block);
  const checked = await readClientYaml(context);
  const added = withSource(checked, path, block);
  const blocks = clientBlocks(added);
  const { find, complete } = sourceLoads(placement, blocks);
  const load = await changeLoadConfiguration(
    context,
    async (before) => {
      if (!isDeepStrictEqual(key, await requiredKey(context, placement))) {
        throw new CommandError(
          "conflict",
          `${label}'s key status changed. Check who set it and the destination before turning the source on again.`,
        );
      }
      unchanged(before, checked);
      return {
        text: added,
        message: `Turn on ${label}`,
        result: {
          undo: (now) => withoutSource(now, path),
          message: `Take ${label} back out: Dagster couldn't load it`,
          reload: async (runner) => reloadUntilGone(runner, find),
          restored: "Dipper removed the new block from client.yaml.",
        },
      };
    },
    verifyAddition(context, placement, blocks, complete),
    `Dagster couldn't load ${label}`,
  );
  const base = {
    source: placement.preset.source,
    ...(placement.connection === undefined ? {} : { connection: placement.connection }),
    wrote: blockText(path, block),
    key,
  };
  if (load === undefined) {
    return {
      ...base,
      next: "Dagster isn't set up here, so it loads the change when it next starts.",
    };
  }
  return {
    ...base,
    load,
    next: `${nextFor(load)}${await declaringOf(context, placement.preset.source)}`,
  };
}

/**
 * What to do first with a load just turned on. A load kept by day loads its days first: until
 * then, load.start refuses it (concept/data-stack.md#history).
 */
function nextFor(load: Load): string {
  const scheduled = load.schedules.length > 0;
  if (load.byDay === true) {
    const then = scheduled
      ? "Then load.start runs it, and load.schedule switches its schedule on."
      : "Then load.start runs it.";
    return `Its days aren't loaded yet: load.history.start loads them from its first day. ${then}`;
  }
  return scheduled
    ? "Its schedule is off: load.schedule switches it on, or load.start runs it once."
    : "It runs by hand: load.start runs it.";
}

/**
 * What is left for a source Dipper Connectors builds no cleaned tables of, such as Google Sheets: dbt
 * reads its raw tables only once source.declare has declared them. Nothing for any other source.
 */
async function declaringOf(context: Context, source: string): Promise<string> {
  const staging = await readStaging(sourcesOf(context));
  if (staging.by_source[source] !== undefined) {
    return "";
  }
  return " Dipper Connectors builds no cleaned tables of it: after its first load, source.declare declares its raw tables, so a dbt model can read them.";
}
