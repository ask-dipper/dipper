// Renaming and removing a scope (concept/access.md#renaming-and-removing-a-scope). Every file that
// names the scope changes with access.yaml, in one commit as the person: people's and groups'
// scopes, the scope's own entry, the Cube model's access policies, and any older file that lists
// it among its groups. A removal is refused while an access policy names the scope.
import { CommandError } from "../errors.ts";
import type { GroupFile } from "../access/group-files.ts";
import { namesGroup } from "../access/group-names.ts";
import { ScopeName } from "./access-change.ts";
import { moveOps } from "./name-moves.ts";

/** Refuses removing a scope an access policy names, so no values show or hide by accident. */
function refuseNamedByPolicy(scope: string, { kind, text, file }: GroupFile): void {
  if (kind === "model" && namesGroup(kind, text, scope)) {
    throw new CommandError(
      "conflict",
      `An access policy in ${file} names ${scope}. Take ${scope} out of it first, so no values show or hide by accident.`,
    );
  }
}

/** scope.rename and scope.remove. */
export const scopeMoves = moveOps({
  kind: "scope",
  Name: ScopeName,
  renames: `Renames a scope everywhere it is named, in one commit: access.yaml, where people and groups hold it, and the Cube model's access policies. Built-in scopes keep their names.`,
  removes: `Removes a scope, so nobody holds it: from access.yaml, its people and groups, and any older file that lists it among its groups. Refused while an access policy in the Cube model names it, with the file to change first.`,
  refuseRemoving: refuseNamedByPolicy,
});
