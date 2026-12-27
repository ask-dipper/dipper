import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { currentViewer } from "../access/subjects.ts";
import { hasRole } from "../access/access.ts";
import { AuditAction, AuditPage, auditOf } from "../usage/audit.ts";

export const usageAudit = defineCommand({
  name: "usage.audit",
  description:
    "Lists the workspace's latest audited actions for admins and developers, up to 100 at a time. For older actions give the last action's at and operation in before. Authorized without an outcome means the action may have happened. metadata says what an export or an access change covered, with the emails, groups and scopes an access.edit named, and the ID and people of a shared chat. No private reads, other inputs or results.",
  input: AuditPage,
  output: Type.Object({ actions: Type.Array(AuditAction) }),
  effects: "read",
  role: "developer",
  orAdmin: true,
  mcp: false,
  agent: false,
  run: async (page, context) => {
    const { person } = await currentViewer(context);
    if (!person.admin && !hasRole(person, "developer")) {
      throw new CommandError("forbidden", "Only admins and developers can read the action audit.");
    }
    const store = auditOf(context);
    try {
      return { result: { actions: await store.list(page) } };
    } catch {
      throw new CommandError("upstream", "The audit log could not be read.");
    }
  },
});
