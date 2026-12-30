// function.approval.*: which functions a person lets change other tools without asking, until the
// function's code changes (concept/connections.md#making-changes). The yes itself is given in chat.
import Type from "typebox";
import { personKey } from "../access/person.ts";
import { defineCommand, type Context } from "../command.ts";
import { FunctionApproval } from "../connections/approvals.ts";
import { CommandError, required } from "../errors.ts";
import { FunctionName } from "../functions/schema.ts";

const mine = ({ functionApprovals, person }: Context) => ({
  store: required(functionApprovals, "Nothing here keeps approvals."),
  person: personKey(person.email),
});

export const functionApprovalList = defineCommand({
  name: "function.approval.list",
  description:
    "Lists the functions you let make changes in other tools without asking you, with the code and the limit each yes covers. A function whose code is other than that asks again.",
  input: Type.Object({}, { additionalProperties: false }),
  output: Type.Object({ approvals: Type.Array(FunctionApproval) }),
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (_input, context) => {
    const { store, person } = mine(context);
    return { result: { approvals: [...(await store.list(person))] } };
  },
});

export const functionApprovalRevoke = defineCommand({
  name: "function.approval.revoke",
  description:
    "Takes back your yes for a function, so Dipper asks before it next makes changes in other tools for you. Doesn't stop a routine that runs it: pause that with routine.pause.",
  example: { name: "workspace.pause_ads" },
  input: Type.Object({ name: FunctionName }, { additionalProperties: false }),
  output: Type.Object({ name: Type.String() }),
  effects: "write",
  // It only makes Dipper ask again, so it needs no question.
  unasked: true,
  role: "viewer",
  mcp: false,
  run: async ({ name }, context) => {
    const { store, person } = mine(context);
    if (!(await store.remove(person, name))) {
      throw new CommandError(
        "not_found",
        `You haven't let ${name} run without asking. function.approval.list has those you have.`,
      );
    }
    return { result: { name } };
  },
});
