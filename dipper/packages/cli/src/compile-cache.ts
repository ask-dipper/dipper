// Where Node keeps the code it has compiled, so help starts sooner. stack/client.sh names the same
// folder, by the same rules, for everything that needs the stack's settings.
import { lstatSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Whether this is a real folder of this account's that no other account can write to. */
function isPrivate(folder: string): boolean {
  const found = lstatSync(folder);
  return found.isDirectory() && found.uid === process.getuid?.() && (found.mode & 0o022) === 0;
}

/** The cache's folder, or undefined where another account could plant code for Node to run. */
export function compileCacheDir(home = homedir()): string | undefined {
  const top = join(home, ".dipper");
  const parent = join(top, "cache");
  const folder = join(parent, "node");
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      // Such as a home folder that can't be written. The cache only saves time.
      return undefined;
    }
    throw error;
  }
  return [top, parent, folder].every((path) => isPrivate(path)) ? folder : undefined;
}
