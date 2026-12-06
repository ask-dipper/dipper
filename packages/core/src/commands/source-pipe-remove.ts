// source.pipe.remove: unpublishing one of the client's own pipes
// (concept/connectors.md#a-published-pipe). Its files and its listing in client.yaml leave the
// client repo in one commit as the person, and Dagster loads the client again without it.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { removePipe } from "../pipes/turn-off.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";
import { NamedPipe } from "../pipes/schema.ts";

export const sourcePipeRemove = defineCommand({
  name: "source.pipe.remove",
  description: `Unpublishes one of the client's own pipes: deletes pipes/<pipe>.yaml, its Python, and the dbt source file that declares its raw tables, and takes its listing out of client.yaml, in one commit as you, then has Dagster load the client again until its load pipe_<pipe>_load is gone. If Dagster can't load the client without it, Dipper puts it all back. ${ONLY} Its raw tables stay in the warehouse until source.data.remove, and its key stays saved until source.key.remove. Refused while one of the client's dbt models reads the pipe's raw tables with source(), or while a run of its load is queued or running. Returns the files it deleted, the listing it took out, and what is next.`,
  guidance:
    "Use when a developer asks to unpublish, remove, or stop loading a pipe they built, once they confirm. It's the pipe's step in removing a source completely, in place of source.remove. When it's refused, say what still needs the pipe: for runs, offer run.cancel for the runs it names; for a model that reads its raw tables, offer dbt.remove for it, after anything that reads it.",
  input: NamedPipe,
  output: Type.Object({
    pipe: Type.String(),
    deleted: Type.Array(Type.String(), { description: "The files the commit deleted." }),
    removed: Type.Optional(
      Type.String({ description: "The listing it took out of client.yaml, as YAML." }),
    ),
    next: Type.String({ description: "What happened in Dagster, and what stays, in words." }),
  }),
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ pipe }, context) => ({ result: await removePipe(context, pipe) }),
});
