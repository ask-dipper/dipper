import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { checkedAccess, EVERYONE, findPerson, principalIdOf, type Person } from "./access.ts";
import { withAccessIds } from "./edit.ts";
import { readAccessFile } from "./file.ts";
import type { RepoChange } from "../repo/files.ts";
import type { SubjectEntry, SubjectKind } from "../repo/subject.ts";
import type { StoredId } from "../repo/subject-check.ts";

/** A historical lookup can outlive the rights under which it was requested. */
export async function currentViewer(
  context: Context,
): Promise<Context & { readonly principalId: string | undefined }> {
  const text = await readAccessFile(context.repoDir);
  const person = findPerson(text, context.person.email);
  const principalId = principalIdOf(text, person);
  if (
    principalId === null ||
    context.principalId === null ||
    (context.principalId !== undefined && context.principalId !== principalId)
  ) {
    throw new CommandError("forbidden", "The account changed. Try again with current access.");
  }
  return { ...context, person, principalId };
}

interface AccessContext {
  readonly repoDir: string;
  readonly person: Person;
}

/** The caller supplies the current actor. Keep hidden entries for identity collision checks. */
export async function accessSubjects({ repoDir, person }: AccessContext): Promise<SubjectEntry[]> {
  const { file } = checkedAccess(await readAccessFile(repoDir));
  const entries: SubjectEntry[] = [
    { kind: "workspace", name: "workspace", id: file.workspaceId, visible: true },
    { kind: "group", name: EVERYONE, id: file.workspaceId, visible: true },
  ];
  for (const [name, group] of Object.entries(file.groups ?? {})) {
    if (name !== EVERYONE) {
      entries.push({
        kind: "group",
        name,
        id: typeof group === "string" ? undefined : group.id,
        visible: person.admin || person.groups.includes(name),
      });
    }
  }
  for (const { id, email, support } of file.people) {
    entries.push({
      kind: "person",
      name: email,
      id,
      visible:
        support !== true && (person.admin || person.email.toLowerCase() === email.toLowerCase()),
    });
  }
  return entries;
}

/** Every ID access.yaml holds, for the repo check. People are named by their place in the list. */
export function storedAccessIds(text: string): StoredId[] {
  const { people, groups = {}, workspaceId } = checkedAccess(text).file;
  const stored: { kind: SubjectKind; holder: string; value: string | undefined }[] = [
    { kind: "group", holder: `The group ${EVERYONE}`, value: workspaceId },
    ...Object.entries(groups).map(([name, group]) => ({
      kind: "group" as const,
      holder: `The group ${name}`,
      value: typeof group === "string" ? undefined : group.id,
    })),
    ...people.map(({ id }, at) => ({
      kind: "person" as const,
      holder: `Entry ${String(at + 1)} under people`,
      value: id,
    })),
  ];
  return stored
    .filter(({ value }) => value !== undefined)
    .map((each) => ({ ...each, file: "access.yaml" }));
}

/** Only the explicit backfill writes the prepared change, under the caller's repo lock. */
export async function prepareAccessSubjects({ repoDir }: AccessContext): Promise<RepoChange[]> {
  const before = await readAccessFile(repoDir);
  const text = withAccessIds(before);
  return text === before ? [] : [{ file: "access.yaml", text }];
}
