// Per-user data under a trusted, operator-configured data root. Restrict only Dipper's own
// subdirectories. Other folders under the root are intentionally shared with Cube or ingestion.
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  mkdirSync,
  openSync,
  type Stats,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import { ifMissing } from "./repo/files.ts";

const LOCAL = constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** Apply permissions to the opened directory itself, even when upgrading an existing store. */
export async function privateDirectory(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await restrictDirectory(dir);
}

/** Also used for existing spill folders that must not be created on a clean start. */
export async function restrictDirectory(dir: string): Promise<void> {
  const directory = await open(dir, constants.O_DIRECTORY | LOCAL);
  try {
    if (((await directory.stat()).mode & 0o7777) !== 0o700) {
      await directory.chmod(0o700);
    }
  } finally {
    await directory.close();
  }
}

function needsRestriction(info: Stats): boolean {
  if (!info.isFile() || info.nlink !== 1) {
    throw new Error("Dipper's private data must be in a regular file with no other links.");
  }
  return (info.mode & 0o7777) !== 0o600;
}

async function restrict(file: FileHandle): Promise<void> {
  if (needsRestriction(await file.stat())) {
    await file.chmod(0o600);
  }
}

/** Restrict an existing regular file without following links. A database may have no journal. */
export async function restrictExisting(path: string): Promise<boolean> {
  const file = await open(path, constants.O_RDONLY | LOCAL).catch(ifMissing(undefined));
  if (file === undefined) {
    return false;
  }
  try {
    await restrict(file);
    return true;
  } finally {
    await file.close();
  }
}

/** For an existing file in a private directory. Never follow a link to change its target. */
export async function readPrivateText(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | LOCAL);
  try {
    await restrict(file);
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

/** Replaces a file in its own private directory whole, so a crash leaves the old text or the new. */
export async function writePrivateText(path: string, text: string): Promise<void> {
  await privateDirectory(dirname(path));
  const staged = `${path}.${randomUUID()}`;
  try {
    const file = await open(staged, "wx", 0o600);
    try {
      await file.writeFile(text, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(staged, path);
  } finally {
    await rm(staged, { force: true });
  }
}

const sqliteFiles = ["", "-wal", "-shm", "-journal"].map((suffix) => ({
  suffix,
  flags: LOCAL | constants.O_RDWR | (suffix === "" ? constants.O_CREAT : 0),
}));

/** SQLite opens the file by name. Protect its directory and any recovered journal first. */
export async function preparePrivateSqlite(path: string): Promise<void> {
  await privateDirectory(dirname(path));
  for (const { suffix, flags } of sqliteFiles) {
    const opened = open(path + suffix, flags, 0o600);
    const file = suffix === "" ? await opened : await opened.catch(ifMissing(undefined));
    if (file !== undefined) {
      try {
        await restrict(file);
      } finally {
        await file.close();
      }
    }
  }
}

function openPrivate(path: string, flags: number, optional: boolean): number | undefined {
  try {
    return openSync(path, flags, 0o600);
  } catch (error) {
    if (optional) {
      ifMissing(undefined)(error);
      return;
    }
    throw error;
  }
}

/** For synchronous transactions that open and close their own SQLite connection. */
export function preparePrivateSqliteSync(path: string): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const directory = openSync(dir, constants.O_DIRECTORY | LOCAL);
  try {
    if ((fstatSync(directory).mode & 0o7777) !== 0o700) {
      fchmodSync(directory, 0o700);
    }
  } finally {
    closeSync(directory);
  }
  for (const { suffix, flags } of sqliteFiles) {
    const file = openPrivate(path + suffix, flags, suffix !== "");
    if (file !== undefined) {
      try {
        if (needsRestriction(fstatSync(file))) {
          fchmodSync(file, 0o600);
        }
      } finally {
        closeSync(file);
      }
    }
  }
}
