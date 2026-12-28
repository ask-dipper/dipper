// Reads a client repo's access.yaml. Kept apart from access.ts, which imports no Node module.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Access, listHolders, parseAccess } from "./access.ts";
import { manages } from "./narrows.ts";
import { personKey } from "./person.ts";

/** The text of access.yaml in the client repo. Throws if the file is missing. */
export async function readAccessFile(repoDir: string): Promise<string> {
  return readFile(join(repoDir, "access.yaml"), "utf8");
}

/** Whether access.yaml in the client repo lists the email, in any case, or the routine's key. */
export async function accessLists(repoDir: string, email: string): Promise<boolean> {
  return (await accessLacks(repoDir, [email])).length === 0;
}

/** Which of the emails access.yaml doesn't list, in any case, from one read of the file. */
export async function accessLacks(repoDir: string, emails: readonly string[]): Promise<string[]> {
  const people = new Set(
    listHolders(await readAccessFile(repoDir)).map((person) => person.toLowerCase()),
  );
  return emails.filter((email) => !people.has(email.toLowerCase()));
}

/** The people who look after this routine of the workspace's, by email in lowercase. */
export function managersIn({ people, routines }: Access, key: string): string[] {
  const routine = routines.find(({ email }) => email === key);
  return routine === undefined
    ? []
    : people.filter((person) => manages(person, routine)).map(({ email }) => personKey(email));
}

/** What the routine with this key is called, while access.yaml lists it. */
export async function routineName(repoDir: string, key: string): Promise<string | undefined> {
  const { routines } = parseAccess(await readAccessFile(repoDir));
  return routines.find(({ email }) => email === key)?.routine;
}

/** The keys of the workspace's routines that this person looks after. */
export async function managedBy(repoDir: string, email: string): Promise<string[]> {
  const { people, routines } = parseAccess(await readAccessFile(repoDir));
  const person = people.find((each) => personKey(each.email) === personKey(email));
  return person === undefined
    ? []
    : routines.filter((routine) => manages(person, routine)).map((routine) => routine.email);
}
