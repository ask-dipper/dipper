// Replaces a client repo file whole. Readers take no lock, so one must never see a file that is
// empty or half written, and a crash mid-write must not leave one. client.yaml alone is written in
// place (change.ts).
import { randomUUID } from "node:crypto";
import { chmod, open, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ifMissing } from "./files.ts";

const ASIDE = /^\.dipper-[0-9a-f-]+\.tmp$/;

/** Whether a name in a folder is a file on its way to replacing another, which a scan leaves out. */
export function isAside(name: string): boolean {
  return ASIDE.test(name);
}

/** Writes the text beside the file, then renames it into place. Keeps its mode and any link to it. */
export async function replaceFile(path: string, text: string): Promise<void> {
  const target = await realpath(path).catch(ifMissing(path));
  const existing = await stat(target).catch(ifMissing(undefined));
  const aside = join(dirname(target), `.dipper-${randomUUID()}.tmp`);
  try {
    await writeFile(aside, text, { flag: "wx" });
    if (existing !== undefined) {
      await chmod(aside, existing.mode);
    }
    await rename(aside, target);
  } catch (error) {
    await unlink(aside).catch(ifMissing(undefined));
    throw error;
  }
}

/**
 * Writes the text over the old one, for a file that must stay the same file on disk. It is cut to
 * its new length last, so a reader never finds it empty, though it may catch it half written.
 */
export async function overwriteFile(path: string, text: string): Promise<void> {
  const file = await open(path, "r+").catch(ifMissing(undefined));
  if (file === undefined) {
    await replaceFile(path, text);
    return;
  }
  try {
    await file.writeFile(text);
    await file.truncate(Buffer.byteLength(text));
  } finally {
    await file.close();
  }
}
