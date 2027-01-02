// The parts of command.list and command.describe that the CLI's help prints for a Dipper on
// another machine. Kept loose, so a newer server that adds a field or an effect still has help.
import Type, { type Static } from "typebox";

export const RemoteGroups = Type.Object({
  groups: Type.Array(Type.Object({ group: Type.String(), about: Type.String() })),
});

export const RemoteCommands = Type.Object({
  commands: Type.Array(
    Type.Object({
      name: Type.String(),
      about: Type.String(),
      effects: Type.Optional(Type.String()),
    }),
  ),
});

/** What command.describe returns for one command, on this server as on another. */
export const RemoteCommand = Type.Object({
  name: Type.String(),
  description: Type.String(),
  summary: Type.Optional(Type.String()),
  guidance: Type.Optional(Type.String()),
  effects: Type.String(),
  role: Type.String(),
  admin: Type.Optional(Type.Boolean()),
  support: Type.Optional(Type.Boolean()),
  orAdmin: Type.Optional(Type.Boolean()),
  orSupport: Type.Optional(Type.Boolean()),
  orWarehouse: Type.Optional(Type.Boolean()),
  orAppEdit: Type.Optional(Type.Boolean()),
  starts: Type.Optional(Type.Literal("run")),
  example: Type.Optional(Type.Unknown()),
  input: Type.Optional(Type.Unknown()),
  component: Type.Optional(Type.Unknown()),
});
export type RemoteCommand = Static<typeof RemoteCommand>;
