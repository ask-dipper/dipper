// A catalog of made-up commands, for tests of what runs commands by name.
import type { CallContext } from "../calls/caller.ts";
import { failure, type Command, type Commands } from "../calls/command.ts";

export function commandCatalog<C extends CallContext>(
  commands: readonly Command<C>[],
): Commands<C> {
  const byName = new Map(commands.map((command) => [command.name, command]));
  return {
    find: (name) => byName.get(name),
    run: async (name, input, context) =>
      (await byName.get(name)?.execute(input, context)) ??
      failure("unknown_command", `There is no command ${name}.`),
  };
}
