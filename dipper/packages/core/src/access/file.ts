// Reads a client repo's access.yaml. Kept apart from access.ts, which imports no Node module.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { findPerson, listPeople } from "./access.ts";

/** The text of access.yaml in the client repo. Throws if the file is missing. */
export async function readAccessFile(repoDir: string): Promise<string> {
  return readFile(join(repoDir, "access.yaml"), "utf8");
}

/** Whether access.yaml in the client repo lists the email, in any case. */
export async function accessLists(repoDir: string, email: string): Promise<boolean> {
  return (await accessLacks(repoDir, [email])).length === 0;
}

/** Which of the emails access.yaml doesn't list, in any case, from one read of the file. */
export async function accessLacks(repoDir: string, emails: readonly string[]): Promise<string[]> {
  const people = new Set(
    listPeople(await readAccessFile(repoDir)).map((person) => person.toLowerCase()),
  );
  return emails.filter((email) => !people.has(email.toLowerCase()));
}

/** The caller with the rights access.yaml gives them now. A long read can outlive the ones it began with. */
export async function currentViewer(context: Context): Promise<Context> {
  return {
    ...context,
    person: findPerson(await readAccessFile(context.repoDir), context.person.email),
  };
}
