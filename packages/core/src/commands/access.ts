// What the app settings menu's dialogs offer (concept/interface.md#app-and-hub-pages): the groups
// an app can name, for Visibility, and the people who could own it, for Owner.
import { NOTHING } from "../strict.ts";
import { describeGroups, listPeople } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { AccessResult } from "../access/result.ts";
import { defineCommand } from "../command.ts";

export const accessGet = defineCommand({
  name: "access.get",
  description:
    "Lists the groups in access.yaml an app can name, each with its description, for editors and admins. Admins also get every person's email, to pick an app's owner. Everyone is left out: a workspace app is for everyone.",
  input: NOTHING,
  output: AccessResult,
  effects: "read",
  // Admins with any role, who pick an app's owner (concept/access.md#roles).
  role: "editor",
  orAdmin: true,
  // Only the settings menu needs it, and neither the external MCP nor the in-app agent changes
  // settings.
  mcp: false,
  agent: false,
  run: async (_input, context) => {
    const { person } = context;
    const text = await readAccessFile(context.repoDir);
    const groups = describeGroups(text);
    return { result: person.admin ? { groups, people: listPeople(text) } : { groups } };
  },
});
