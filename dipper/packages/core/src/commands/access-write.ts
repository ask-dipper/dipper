// access.edit: every change to people, groups, and scopes (concept/access.md#changing-people-and-
// groups), as a list of ops the way app.edit takes them. The ops that change access.yaml alone
// apply in order and commit together, as the person; a rename or a removal of a group or a scope
// changes every file that names it, so it goes on its own. Dipper reads access.yaml on every
// request, so a change takes effect on the next one.
import Type, { type TSchema } from "typebox";
import { parseAccess } from "../access/access.ts";
import { AccessEdited } from "../access/result.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import {
  callerNow,
  changeAccess,
  COMMITS_ACCESS,
  MANAGERS,
  type AccessOp,
  type Edit,
  type Editor,
} from "./access-change.ts";
import { groupMoves } from "./access-group-moves.ts";
import { groupOps } from "./access-groups.ts";
import { personOps } from "./access-people.ts";
import { scopeMoves } from "./access-scope-moves.ts";
import { scopeOps } from "./access-scopes.ts";
import { clearAppOwners, clearLeavers, freeAddresses } from "./access-leavers.ts";
import { freeNames } from "./access-names.ts";
import { listedIn, noteMoves, revokeTokensOf, type Moves } from "./access-tokens.ts";
import { clearMcpUsers } from "../mcp/clear-users.ts";
import { clearLimitsOf } from "../settings/limits.ts";
import { moveName } from "./name-moves.ts";

const OPS: readonly AccessOp[] = [
  ...personOps,
  ...groupOps,
  ...groupMoves,
  ...scopeOps,
  ...scopeMoves,
];

/** Any one op: each checks its own fields when it runs. */
const Op: TSchema = Type.Union(OPS.map(({ Input }) => Input));

/** The op an input names. access.edit's schema checked it names one. */
function opOf(input: unknown): AccessOp {
  const name = typeof input === "object" && input !== null && "op" in input ? input.op : undefined;
  const op = OPS.find((each) => each.name === name);
  if (op === undefined) {
    throw new CommandError("invalid_input", `There is no op ${String(name)}.`);
  }
  return op;
}

/**
 * Refuses to take an address off and list it again in one change: what the old person had is cleared
 * before the change is written, so a write that failed would cost someone who is still listed. `gone` holds who earlier ops took off.
 */
function refuseSwap(before: string, after: string, gone: Set<string>): void {
  const [was, now] = [listedIn(before), listedIn(after)];
  for (const email of now) {
    if (!was.has(email) && gone.has(email)) {
      throw new CommandError(
        "invalid_input",
        `Remove ${email} in an access.edit of its own, then add the address again in another. Nothing changed.`,
      );
    }
  }
  for (const email of was) {
    if (!now.has(email)) {
      gone.add(email);
    }
  }
}

/** The ops' changes one after another, each reading the text the one before it left. */
function inOrder(
  context: Context,
  ops: readonly unknown[],
): Editor<{ results: ReturnType<Edit["result"]>[] }> {
  return (before) => {
    const caller = callerNow(context, before);
    let text = before;
    const edits: Edit[] = [];
    const gone = new Set<string>();
    for (const input of ops) {
      const { edit } = opOf(input);
      if (edit === undefined) {
        throw new CommandError(
          "invalid_input",
          "Rename or remove a group or a scope on its own, in an access.edit of its own.",
        );
      }
      const made = edit(caller, input)(text, parseAccess(text));
      refuseSwap(text, made.text, gone);
      edits.push(made);
      text = made.text;
    }
    return {
      text,
      message: edits.map(({ message }) => message).join("; "),
      result: (after) => ({ results: edits.map(({ result }) => result(after)) }),
    };
  };
}

export const accessEdit = defineCommand({
  name: "access.edit",
  description: `Changes people, groups, and scopes in access.yaml with one or more ops, applied in order and committed together, so either all of them happen or none does. Returns each op's result, in order, as access.yaml reads after all of them. The person ops add, change, and remove someone; group.create, group.describe, group.add_people, and group.remove_people change groups; scope.create, scope.describe, scope.give, and scope.take change scopes. group.rename, group.remove, scope.rename, and scope.remove change every file that names the name, apps, hubs, events, skills, MCP servers, and the Cube model's access policies, so each goes alone. Built-in groups and scopes keep their names. ${COMMITS_ACCESS}`,
  guidance:
    "Read access.list first, match existing people by email, and confirm exact email and role for new people without guessing. Only admins can change an admin or the admin flag; never change yourself or a support account. Show who gains or loses access (including inherited scopes) before acting, reread access.list to verify, and offer access.person.invite separately only when asked.",
  input: Type.Object(
    {
      ops: Type.Array(Op, {
        minItems: 1,
        maxItems: 50,
        description: "The changes, in the order to make them.",
      }),
    },
    strict,
  ),
  output: AccessEdited,
  effects: "write",
  ...MANAGERS,
  example: { ops: [{ op: "group.add_people", group: "brand", people: ["sam@acme.com"] }] },
  run: async ({ ops }, context) => {
    const [first] = ops;
    const move = ops.length === 1 ? opOf(first).move : undefined;
    if (move !== undefined) {
      const moving = move(first);
      const { name, files, left } = await moveName(context, moving);
      return {
        result: {
          results: [{ [moving.kind]: name, files }],
          ...(left === undefined ? {} : { oldName: left }),
        },
      };
    }
    const moves: Moves = { joined: new Set(), left: new Set(), named: new Set() };
    const { result } = await changeAccess(
      context,
      noteMoves(inOrder(context, ops), moves),
      async () => {
        await freeNames(context, moves.named);
        await freeAddresses(context, moves.joined);
      },
      async () => {
        const emails = new Set([...moves.left, ...moves.joined]);
        return [
          ...(await clearAppOwners(context.repoDir, emails)),
          ...(await clearLimitsOf(context.repoDir, emails)),
          ...(await clearMcpUsers(context.repoDir, { people: emails, groups: moves.named })),
        ];
      },
    );
    const leftBehind = await clearLeavers(context, moves.left);
    const signIns = await revokeTokensOf(context, moves, leftBehind);
    return {
      result: {
        ...result,
        ...(signIns === undefined ? {} : { signIns }),
        ...(leftBehind === undefined ? {} : { leftBehind }),
      },
    };
  },
});
