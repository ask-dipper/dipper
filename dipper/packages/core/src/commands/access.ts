// What the app settings menu's dialogs offer (concept/interface.md#app-and-hub-pages): the groups
// an app can name, for Visibility, and the people it could be shared with or handed to.
import { NOTHING } from "../strict.ts";
import { describeGroups, listPeople } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { AccessResult } from "../access/result.ts";
import { defineCommand } from "../command.ts";

export const accessGet = defineCommand({
  name: "access.get",
  description:
    "Lists the groups in access.yaml an app can name, each with its description, and every person's email, to share an app with someone or pick its owner, for editors and admins. Everyone is left out: a workspace app is for everyone.",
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
    const text = await readAccessFile(context.repoDir);
    const groups = describeGroups(text);
    return { result: { groups, people: listPeople(text) } };
  },
});
