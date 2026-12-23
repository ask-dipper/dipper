// Reads a client repo's access.yaml. Kept apart from access.ts, which imports no Node module.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { listPeople } from "./access.ts";

/** The text of access.yaml in the client repo. Throws if the file is missing. */
export async function readAccessFile(repoDir: string): Promise<string> {
  return readFile(join(repoDir, "access.yaml"), "utf8");
}

/** Whether access.yaml in the client repo lists the email, in any case. */
export async function accessLists(repoDir: string, email: string): Promise<boolean> {
  const people = listPeople(await readAccessFile(repoDir));
  return people.some((person) => person.toLowerCase() === email.toLowerCase());
}
