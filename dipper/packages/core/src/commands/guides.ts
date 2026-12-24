import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { agentGuidesFor } from "../guide/agent.ts";

const Summary = { name: Type.String(), description: Type.String() };

export const guideList = defineCommand({
  name: "guide.list",
  description:
    "Lists Dipper’s task guides for agents on this connection. Load the relevant instructions with guide.get before substantial work.",
  input: Type.Object({}, { additionalProperties: false }),
  output: Type.Array(Type.Object(Summary)),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_, context) => ({
    result: (await agentGuidesFor(context)).map(({ name, description }) => ({ name, description })),
  }),
});

export const guideGet = defineCommand({
  name: "guide.get",
  description:
    "Reads Dipper’s instructions for doing one task well. They do not grant access or replace command checks or the person’s approval.",
  example: { name: "build-a-dashboard" },
  input: Type.Object(
    {
      name: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$", maxLength: 64 }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ ...Summary, instructions: Type.String() }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ name }, context) => {
    const guide = (await agentGuidesFor(context)).find((item) => item.name === name);
    if (guide === undefined) {
      throw new CommandError(
        "not_found",
        `No guide named ${name} is available here. Use guide.list to find one.`,
      );
    }
    return { result: { name, description: guide.description, instructions: guide.instructions } };
  },
});
