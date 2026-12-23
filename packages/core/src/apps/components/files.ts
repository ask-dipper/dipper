// Reads the code of an app's custom components from the client repo, as it is or at a commit.
import { createHash } from "node:crypto";
import { ComponentFilePath } from "@dipper/contracts";
import { Value } from "typebox/value";
import { filesAt, filesUnder } from "../custom/files.ts";
import type { CodeFiles } from "./code.ts";

const isCode = (path: string): boolean => Value.Check(ComponentFilePath, path);

/** The published code of the app's components. */
export async function readCode(repoDir: string, id: string): Promise<CodeFiles> {
  return filesUnder(repoDir, id, ["components"], isCode);
}

/** The code as it was at a commit. */
export async function codeAt(repoDir: string, id: string, commit: string): Promise<CodeFiles> {
  return (await filesAt(repoDir, id, commit, isCode)) ?? {};
}

/** Tells two versions of the code apart. */
export function codeHash(files: CodeFiles): string {
  const ordered = Object.entries(files).toSorted(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256").update(JSON.stringify(ordered)).digest("hex");
}
