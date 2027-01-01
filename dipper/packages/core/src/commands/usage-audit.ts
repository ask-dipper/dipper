// usage.audit: the log of who did what, and of what Dipper changed in other tools.
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { currentViewer } from "../access/file.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { OUTSIDE_ID } from "../connections/schema.ts";
import { strict } from "../strict.ts";
import { feedsModel } from "../surface.ts";
import { AuditAction, AuditPage, auditOf } from "../usage/audit.ts";
import { OutsideChange } from "../usage/outside-change.ts";

const Outside = Type.Object(
  {
    outside: Type.Literal(true, { description: "List changes in other tools." }),
    connection: Type.Optional(
      Type.String({ pattern: OUTSIDE_ID, description: "A connection's ID, or an MCP server's." }),
    ),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
  },
  strict,
);

/** Refuses anyone who isn't an admin or a developer now, whatever they were when they signed in. */
async function mustReadLog(context: Context): Promise<void> {
  const { person } = await currentViewer(context);
  if (!person.admin && !hasRole(person, "developer")) {
    throw new CommandError("forbidden", "Only admins and developers can read the action log.");
  }
}

export const usageAudit = defineCommand({
  name: "usage.audit",
  description:
    "Lists what was done, for admins and developers. With outside: true, lists what Dipper changed in other tools, through a connection or an MCP server, the newest first: when, as whom, by which function or in chat, what was sent, and what the tool answered. A change made with someone's own sign-in names the tool alone. One that is unknown was sent and never answered, so it may or may not have happened. Without it, lists the workspace's latest audited actions, up to 100 at a time, which chat and other AI models can't read. For older actions give the last action's at and operation in before. Authorized without an outcome means the action may have happened. metadata says what an export or an access change covered, with the emails, groups and scopes an access.edit named. No private reads, other inputs or results.",
  guidance:
    "Use with outside: true when someone asks what Dipper changed in another tool, or whether a change went through.",
  example: { outside: true },
  input: Type.Union([AuditPage, Outside]),
  output: Type.Union([
    Type.Object({ actions: Type.Array(AuditAction) }),
    Type.Object({ changes: Type.Array(OutsideChange) }),
  ]),
  effects: "read",
  role: "developer",
  orAdmin: true,
  mcp: "developer",
  run: async (input, context) => {
    await mustReadLog(context);
    const store = auditOf(context);
    if ("outside" in input) {
      const { connection, limit = 50 } = input;
      return { result: { changes: await store.changes({ connection, limit }) } };
    }
    if (feedsModel(context.surface)) {
      throw new CommandError(
        "forbidden",
        "The action log is for people: read it with dipper usage.audit in a terminal. Here, outside: true lists what Dipper changed in other tools.",
      );
    }
    try {
      return { result: { actions: await store.list(input) } };
    } catch {
      throw new CommandError("upstream", "The audit log could not be read.");
    }
  },
});
