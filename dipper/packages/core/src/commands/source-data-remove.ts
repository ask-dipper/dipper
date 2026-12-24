// source.data.remove: deleting what a source loaded, once it's off
// (concept/connectors.md#removing-a-sources-data). Dipper names the source to Dipper Connectors'
// source_drop job, never a table: the job works out what is the source's and deletes it. Dipper
// refuses first while client.yaml turns the source on, or a run of its jobs is queued or running.
import Type from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { CommandError } from "../errors.ts";
import { LoadRun } from "../loads/runner.ts";
import { readClientYaml } from "../loads/current.ts";
import { startDrop } from "../loads/drops.ts";
import { pipeFile } from "../pipes/draft.ts";
import { PipeName } from "../pipes/schema.ts";
import { pipeLoad } from "../pipes/turn-on.ts";
import { fileLog } from "../repo/git.ts";
import { clientBlocks } from "../sources/client-yaml.ts";
import { presetNamed, readLibrary } from "../sources/library.ts";
import { placementOf } from "../sources/placement.ts";
import { Connection } from "../sources/schemas.ts";
import { sourcesOf } from "../sources/setup.ts";
import { activeRunReasons } from "../sources/active-runs.ts";
import { sourceLoads } from "../sources/load-owner.ts";

/** The source whose data goes, as Dipper Connectors' source_drop names it, and how to tell it's done. */
interface Dropping {
  /** The library source's name, <source>.<connection> for a connection, or the pipe's name. */
  readonly name: string;
  /** Its block's path in client.yaml. */
  readonly path: readonly string[];
  /** Whether a job is one of the source's. */
  readonly owns: (job: string) => boolean;
  /** The command that turns it off. */
  readonly off: string;
}

/** A source from the connector library, or one of the client's own pipes, published now or before. */
async function droppingOf(
  context: Context,
  source: string,
  connection: string | undefined,
): Promise<Dropping> {
  const presets = await readLibrary(sourcesOf(context));
  if (presets.some((each) => each.source === source) || !Value.Check(PipeName, source)) {
    const placement = placementOf(presetNamed(presets, source), connection);
    const blocks = clientBlocks(await readClientYaml(context));
    const owns = sourceLoads(placement, blocks).jobs(presets);
    return { name: placement.label, path: placement.path, owns, off: "source.remove" };
  }
  if (connection !== undefined) {
    throw new CommandError("invalid_input", `The pipe ${source} has no named connections.`);
  }
  // A pipe source.pipe.remove unpublished is in the client repo's history only.
  if ((await fileLog(context.repoDir, pipeFile(source))).length === 0) {
    throw new CommandError(
      "not_found",
      `The connector library has no source named ${source}, and the client repo never published a pipe by that name. source.list lists the sources.`,
    );
  }
  const owns = (job: string) => job === pipeLoad(source);
  return { name: source, path: ["pipes", source], owns, off: "source.pipe.remove" };
}

/** Refuses while client.yaml turns the source on, or a run of its jobs is queued or running. */
async function mustBeOff(context: Context, { name, path, owns, off }: Dropping): Promise<void> {
  const reasons: string[] = [];
  if (clientBlocks(await readClientYaml(context)).has(path)) {
    reasons.push(`client.yaml turns it on: ${off} turns it off first.`);
  }
  reasons.push(...(await activeRunReasons(context, { jobs: owns })));
  if (reasons.length > 0) {
    throw new CommandError("conflict", `${name}'s data stays. ${reasons.join(" ")}`);
  }
}

const NEXT =
  "Dipper Connectors' source_drop deletes its raw tables, its cleaned tables, the loader's record of where it stopped, its coverage, and Dagster's record of the days it loaded. run.wait waits for it. Its key stays saved until source.key.remove. Turned on again, it loads from the start, as far back as the tool still has its data.";

export const sourceDataRemove = defineCommand({
  name: "source.data.remove",
  description:
    "Deletes everything Dipper Connectors keeps for a source that is off, for developers: its raw tables, its cleaned tables, the loader's record of where it stopped, its coverage, so its freshness is unknown again, and Dagster's record of the days it loaded. It starts Dipper Connectors' source_drop job with the source's name, never a table's: drop is its run, which run.wait waits for. It can't be undone: turned on again, the source loads from the start, as far back as the tool still has its data. Its key stays saved until source.key.remove. For a client's own pipe, name the pipe, also once source.pipe.remove has unpublished it. Refused while client.yaml turns the source on, or while a run of its jobs is queued or running.",
  guidance:
    "Use when a developer asks to delete a source's data, or to start a source over, once it's off and they confirm: name what goes and say it can't be undone. It's the step after source.remove, or source.pipe.remove for a pipe, in removing a source completely. When it's refused, offer source.remove, source.pipe.remove, or run.cancel, as it says.",
  input: Type.Object(
    {
      source: Type.String({
        description: "The source's name, as source.list gives it, or the client's own pipe's.",
      }),
      connection: Type.Optional(Connection),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    source: Type.String({ description: "The name source_drop was given." }),
    drop: LoadRun,
    next: Type.String({ description: "What goes, and what stays, in words." }),
  }),
  effects: "write",
  starts: "run",
  mcp: "developer",
  role: "developer",
  run: async ({ source, connection }, context) => {
    const dropping = await droppingOf(context, source, connection);
    await mustBeOff(context, dropping);
    const drop = await startDrop(context, DROPS.sourceData, dropping.name);
    return { result: { source: dropping.name, drop, next: NEXT } };
  },
});
