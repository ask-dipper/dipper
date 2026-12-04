// Reads a client repo's access.yaml. Kept apart from access.ts, which imports no Node module.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The text of access.yaml in the client repo. Throws if the file is missing. */
export async function readAccessFile(repoDir: string): Promise<string> {
  return readFile(join(repoDir, "access.yaml"), "utf8");
}
