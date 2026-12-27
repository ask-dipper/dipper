// source.remove: turning a source from Dipper's standard library off
// (concept/connectors.md#turning-a-source-off). Its block leaves client.yaml with the dbt source
// file source.declare wrote, committed as the person, and Dagster loads the client again without it.
import { defineCommand } from "../command.ts";
import { RemovedSource } from "../sources/schemas.ts";
import { presetNamed, readLibrary } from "../toolkit/library.ts";
import { placementOf } from "../toolkit/placement.ts";
import { sourcesOf } from "../sources/setup.ts";
import { removeSource } from "../sources/turn-off.ts";
import { NamedSource } from "./sources.ts";

export const sourceRemove = defineCommand({
  name: "source.remove",
  description:
    "Turns a source off, for developers: takes its block out of client.yaml, and deletes the dbt source file source.declare wrote for its raw tables in the same commit, as you, and has Dagster load the client again. Its load and schedule leave Dagster, and dbt stops building its cleaned tables. The tables it loaded stay in the warehouse until source.data.remove, and its key stays saved. Refused while the source isn't on, while an installed data model depends on it, while one of the client's dbt models reads its cleaned tables, or its raw tables with source(), while a YAML or legacy SQL snapshot watches a raw table whose declaration would be deleted, or while a run of its jobs is queued or running. Turning the source back on creates a new installation without the old links. Returns the block it took out, the files it deleted, and the load that left.",
  guidance:
    "Use when a developer asks to turn a source off or stop loading a tool, once they confirm. Never tell anyone to edit client.yaml by hand. When it's refused, say what still needs the source: for runs, offer run.cancel for the runs it names; for a model that reads its raw tables, offer dbt.remove for it, after anything that reads it. For a YAML snapshot, offer dbt.snapshot.remove. For a legacy SQL snapshot, identify the file the refusal names and explain that it must stop reading the table before retrying.",
  input: NamedSource,
  output: RemovedSource,
  effects: "write",
  mcp: "developer",
  role: "developer",
  run: async ({ source, connection }, context) => {
    const presets = await readLibrary(sourcesOf(context));
    const placement = placementOf(presetNamed(presets, source), connection);
    return { result: await removeSource(context, placement, presets) };
  },
});
