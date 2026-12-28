import type { Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { checkedAccess, EVERYONE, identityIn, type Person } from "./access.ts";
import { withAccessIds } from "./edit.ts";
import { readAccessFile } from "./file.ts";
import type { RepoChange } from "../repo/files.ts";
import type { SubjectEntry, SubjectKind } from "../repo/subject.ts";
import type { StoredId } from "../repo/subject-check.ts";

type Viewer = Context & {
  readonly principalId: string | undefined;
  readonly workspaceId: string | undefined;
};

export interface CurrentAccount {
  readonly viewer: Viewer;
  readonly access: () => SubjectEntry[];
}

/** A historical lookup can outlive the rights under which it was requested. */
export async function currentViewer(context: Context): Promise<Viewer> {
  return (await currentAccount(context)).viewer;
}

/** Keep the caller and their workspace's subjects on the same version of access.yaml. */
export async function currentAccount(context: Context): Promise<CurrentAccount> {
  const text = await readAccessFile(context.repoDir);
  const { person, principalId, workspaceId, subjects } = identityIn(text, context.person.email);
  if (
    principalId === null ||
    context.principalId === null ||
    (context.principalId !== undefined && context.principalId !== principalId)
  ) {
    throw new CommandError("forbidden", "The account changed. Try again with current access.");
  }
  return {
    viewer: { ...context, person, principalId, workspaceId },
    access: subjects,
  };
}

/** A database operation that needs both the workspace and the caller to have durable IDs. */
export async function workspaceActor(
  context: Context,
  action: string,
): Promise<{
  readonly workspace: string;
  readonly person: string;
  readonly email: string;
}> {
  const { person, principalId, workspaceId } = await currentViewer(context);
  const message = `Run subject.initialize before ${action}.`;
  return {
    workspace: required(workspaceId, message),
    person: required(principalId, message),
    email: person.email.toLowerCase(),
  };
}

interface AccessContext {
  readonly repoDir: string;
  readonly person: Person;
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
