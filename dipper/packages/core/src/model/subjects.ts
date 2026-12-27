import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers } from "../cube/client.ts";
import type { RepoChange } from "../repo/files.ts";
import type { SubjectEntry } from "../repo/subject.ts";
import { membersOf, readModel } from "./model.ts";
import { sees } from "./policy.ts";
import { memberId, withMemberIds } from "./subject-ids.ts";

/** Cube decides what can be queried. Also honor restrictions in the live file while Cube reloads. */
export async function memberSubjects(context: Context): Promise<SubjectEntry[]> {
  const model = await readModel(context.repoDir);
  if (model.length === 0) {
    return [];
  }
  const groups = policyNamesOf(context.person);
  const allowed = await loadMembers(context.cube, groups);
  return model.flatMap(({ cube }) =>
    membersOf(cube).map((member): SubjectEntry => {
      const name = `${cube.name}.${member.name}`;
      return {
        kind: "member",
        name,
        id: memberId(member),
        visible:
          cube.public !== false &&
          member.public !== false &&
          allowed.has(name) &&
          groups.some((group) => sees(cube, group, member.name)),
      };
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
