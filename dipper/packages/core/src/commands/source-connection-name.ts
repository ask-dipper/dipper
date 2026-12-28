// source.connection.name.set (concept/connectors.md#naming-a-connection): what people call one of a
// source's connections, wherever Dipper shows its loads and key.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { nameConnection } from "../client-config/connection-names.ts";
import { credentialFiles } from "../sources/credential-files.ts";
import { Connection } from "../sources/schemas.ts";
import { sourcesOf } from "../sources/setup.ts";
import { clientBlocks } from "../toolkit/client-yaml.ts";
import { presetNamed, presetOfFile, readLibrary, type Preset } from "../toolkit/library.ts";
import { connectionOfFile, placementOf } from "../toolkit/placement.ts";

/** The source's connections there are: those client.yaml lists, and those with a key. */
async function connectionsOf(
  context: Context,
  presets: readonly Preset[],
  preset: Preset,
): Promise<string[]> {
  const [clientYaml, files] = await Promise.all([
    readClientYaml(context),
    credentialFiles(sourcesOf(context).settingsDir),
  ]);
  const keyed = files.flatMap((file) =>
    presetOfFile(presets, file) === preset ? (connectionOfFile(preset, file) ?? []) : [],
  );
  return [
    ...new Set([...clientBlocks(clientYaml).namesUnder(["sources", preset.source]), ...keyed]),
  ];
}

export const sourceConnectionNameSet = defineCommand({
  name: "source.connection.name.set",
  description:
    "Changes what people call one connection of a source, for developers, such as East Warehouse for the VeraCore connection east. Dipper shows the name with the connection's loads and key, and commits it as you. Only what is shown changes: the connection keeps its own name in commands, client.yaml, its jobs, and its tables, and nothing loads again. null takes the name away.",
  guidance:
    "Use when someone wants a connection to read better, such as a load titled with a warehouse's code. Ask what to call it: never guess what a code stands for. Keep using the connection's own name in every other command.",
  input: Type.Object(
    {
      source: Type.String({ description: "The source's name, as source.list gives it." }),
      connection: Connection,
      name: Type.Union(
        [Type.String({ minLength: 1, maxLength: 60, pattern: "^\\S(?:.*\\S)?$" }), Type.Null()],
        { description: "What to call it, such as East Warehouse. null takes the name away." },
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    source: Type.String(),
    connection: Connection,
    name: Type.Optional(Type.String({ description: "Left out where it has none now." })),
  }),
  effects: "write",
  role: "developer",
  mcp: "developer",
  example: { source: "veracore", connection: "east", name: "East Warehouse" },
  run: async ({ source, connection, name }, context) => {
    const presets = await readLibrary(sourcesOf(context));
    const preset = presetNamed(presets, source);
    const { label } = placementOf(preset, connection);
    const connections = await connectionsOf(context, presets, preset);
    // A name can still be taken off a connection that is gone.
    if (name !== null && !connections.includes(connection)) {
      throw new CommandError(
        "not_found",
        `There is no connection ${label}. source.key.list gives each source's connections.`,
      );
    }
    await nameConnection(context, { source, connection, connections }, name);
    return { result: { source, connection, ...(name === null ? {} : { name }) } };
  },
});
