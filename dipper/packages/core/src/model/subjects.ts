import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers } from "../cube/client.ts";
import type { RepoChange } from "../repo/files.ts";
import type { SubjectEntry } from "../repo/subject.ts";
import type { StoredId } from "../repo/subject-check.ts";
import { membersOf, readableModel, readModel, type Located } from "./model.ts";
import { sees } from "./policy.ts";
import { memberId, stored, withMemberIds } from "./subject-ids.ts";

/** Cube decides what can be queried. Also honor restrictions in the live file while Cube reloads. */
export async function memberSubjects(context: Context): Promise<SubjectEntry[]> {
  const { model, unreadable } = await readableModel(context.repoDir);
  if (model.length === 0) {
    return [];
  }
  const groups = policyNamesOf(context.person);
  const allowed = await loadMembers(context.cube, groups);
  return model.flatMap(({ cube }) =>
    membersOf(cube).map((member): SubjectEntry => {
      const name = `${cube.name}.${member.name}`;
      const id = memberId(member);
      // A file nobody can read may hold the same ID, so neither can claim it until it is repaired.
      const claimed = id !== undefined && unreadable.some(({ text }) => text.includes(id));
      return {
        kind: "member",
        name,
        id: claimed ? undefined : id,
        visible:
          cube.public !== false &&
          member.public !== false &&
          allowed.has(name) &&
          groups.some((group) => sees(cube, group, member.name)),
      };
    }),
  );
}

/** Every member's ID as the model holds it, for the repo check. */
export function storedMemberIds(model: readonly Located[]): StoredId[] {
  return model.flatMap(({ file, cube }) =>
    membersOf(cube).flatMap((member): StoredId[] => {
      const value = stored(member);
      const holder = `${cube.name}.${member.name}`;
      return value === undefined ? [] : [{ kind: "member", file, holder, value }];
    }),
  );
}

export async function prepareMemberSubjects(context: Context): Promise<RepoChange[]> {
  const files = new Map((await readModel(context.repoDir)).map(({ file, text }) => [file, text]));
  return [...files].flatMap(([file, text]) => {
    const changed = withMemberIds(file, text);
    return changed === text ? [] : [{ file, text: changed }];
  });
}
