// Changes what people call a source's connection, in dipper.config.yaml
// (concept/connectors.md#naming-a-connection).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { connectorTitle } from "../loads/titles.ts";
import { readConnectionNames, type NamesOfConnections } from "../toolkit/connection-names.ts";
import { editClientConfig } from "./edit.ts";

const SETTING = "connection_names";

/** The connection to name, by its source and own name, and the source's connections there are. */
export interface Naming {
  readonly source: string;
  readonly connection: string;
  readonly connections: readonly string[];
}

const same = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();

/** Refuses a name another connection of the source has or goes by, since the two would look the same. */
function refuseTaken(names: NamesOfConnections, naming: Naming, name: string): void {
  const { source, connection, connections } = naming;
  for (const other of connections.filter((each) => each !== connection)) {
    const called = names[`${source}.${other}`];
    const taken = [called, connectorTitle(other), other].find(
      (its) => its !== undefined && same(its, name),
    );
    if (taken !== undefined) {
      throw new CommandError(
        "conflict",
        `${source}.${other} already goes by ${taken}. Pick a name that tells the two apart.`,
      );
    }
  }
}

/** The names of connections that are gone, which another connection may now have. */
const leftBehind = (names: NamesOfConnections, naming: Naming, name: string): string[] =>
  Object.keys(names).filter((key) => {
    const [source, connection = ""] = key.split(".");
    return (
      source === naming.source &&
      connection !== naming.connection &&
      !naming.connections.includes(connection) &&
      same(names[key] ?? "", name)
    );
  });

/** Gives the connection a name for people, or takes it away. Commits as the person. */
export async function nameConnection(
  context: Context,
  naming: Naming,
  name: string | null,
): Promise<void> {
  const key = `${naming.source}.${naming.connection}`;
  await editClientConfig(context, async (doc) => {
    const names = await readConnectionNames(context.repoDir);
    if (name !== null) {
      refuseTaken(names, naming, name);
      for (const gone of leftBehind(names, naming, name)) {
        doc.deleteIn([SETTING, gone]);
      }
      doc.setIn([SETTING, key], name);
    } else if (Object.hasOwn(names, key)) {
      doc.deleteIn(Object.keys(names).length === 1 ? [SETTING] : [SETTING, key]);
    }
    return {
      message: name === null ? `Take the name off ${key}` : `Name the connection ${key} ${name}`,
      result: undefined,
    };
  });
}
