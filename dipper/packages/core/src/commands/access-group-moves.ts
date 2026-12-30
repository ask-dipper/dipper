// Renaming and removing a group (concept/access.md#renaming-and-removing-a-group). Every file that
// names the group changes with access.yaml, in one commit as the person: people's groups, apps,
// hubs, events, skills, MCP servers, and the Cube model's access policies.
import { GroupName } from "./access-change.ts";
import { moveOps } from "./name-moves.ts";

/** group.rename and group.remove. */
export const groupMoves = moveOps({
  kind: "group",
  Name: GroupName,
  renames: `Renames a group everywhere it is named, in one commit: access.yaml, apps, hubs, events, skills, MCP servers, and the Cube model's access policies. Built-in groups keep their names.`,
  removes: `Removes a group everywhere it is named, in one commit: from access.yaml and its people, from apps and hubs, which then show to their other groups, or only their owner and admins, from events, skills, and MCP servers, and the Cube model's access policy lines for it. A new group of the same name won't inherit the old group's stable links. Refused when an event, a skill, or a cube would be left with no group.`,
});
