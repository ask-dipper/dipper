// Changes what people call a source's connection, in dipper.config.yaml
// (concept/connectors.md#naming-a-connection).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readConnectionNames, type NamesOfConnections } from "../toolkit/connection-names.ts";
import { editClientConfig } from "./edit.ts";

const SETTING = "connection_names";

/** Refuses a name another connection of the source has, since the two would look the same. */
function refuseTaken(names: NamesOfConnections, key: string, name: string): void {
  const [source = ""] = key.split(".");
  const taken = Object.entries(names).find(
    ([other, its]) =>
      other !== key && other.startsWith(`${source}.`) && its.toLowerCase() === name.toLowerCase(),
  );
  if (taken !== undefined) {
    throw new CommandError(
      "conflict",
      `${taken[0]} is already called ${taken[1]}. Pick a name that tells the two apart.`,
    );
  }
}

/** Gives the connection a name for people, or takes it away. Commits as the person. */
export async function nameConnection(
  context: Context,
  key: string,
  name: string | null,
): Promise<void> {
  await editClientConfig(context, async (doc) => {
    const names = await readConnectionNames(context.repoDir);
    if (name !== null) {
      refuseTaken(names, key, name);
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
