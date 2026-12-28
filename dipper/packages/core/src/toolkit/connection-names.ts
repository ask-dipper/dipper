// What people call a source's connection (concept/connectors.md#naming-a-connection), from
// `connection_names` in dipper.config.yaml. Only what Dipper shows changes: the connection keeps its
// own name in client.yaml, its jobs, and its tables. client-config/connection-names.ts changes one.
import Type, { type Static } from "typebox";
import { parseYaml } from "../parse.ts";
import { repoText } from "../repo/files.ts";

const CONFIG_FILE = "dipper.config.yaml";

/** What people call each connection, by its source and name, such as bigquery.vendor. */
export const ConnectionNames = Type.Record(
  Type.String({ pattern: "^[a-z][a-z0-9_]*\\.[a-z][a-z0-9_]*$" }),
  Type.String({ minLength: 1, maxLength: 60, pattern: "^\\S(?:.*\\S)?$" }),
  {
    additionalProperties: false,
    description: "What people call each connection of a source, such as bigquery.vendor: Vendor.",
  },
);

/** The part of dipper.config.yaml this module reads. Other keys are allowed and ignored. */
const ConfigFile = Type.Object({ connection_names: Type.Optional(ConnectionNames) });

/** Each named connection's name for people, by its source and own name, such as bigquery.vendor. */
export type NamesOfConnections = Static<typeof ConnectionNames>;

export async function readConnectionNames(repoDir: string): Promise<NamesOfConnections> {
  const text = await repoText(repoDir, CONFIG_FILE);
  return text === undefined || text.trim() === ""
    ? {}
    : (parseYaml(ConfigFile, text, CONFIG_FILE).connection_names ?? {});
}
