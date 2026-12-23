// The client repo's files as they are on disk now, each as the same object for as long as its text
// stays the same, so that what is worked out from a file can be kept beside it and worked out again
// only after a change. An edit nobody has committed shows at once: nothing here reads git.
//
// What is kept describes whole files and is the same for everyone. Never keep anything already
// cut down to what one person or group may see.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { ifMissing } from "./files.ts";

/** A file's path in the client repo and its text. */
export interface LiveFile {
  readonly file: string;
  readonly text: string;
}

interface Kept {
  readonly entry: LiveFile;
  readonly signature: string;
  /** Whether the file had been left alone long enough for its signature to tell of any later write. */
  readonly settled: boolean;
}

/** Longer than the coarsest file times, so two quick writes can't leave the same signature. */
const SETTLED_AFTER_MS = 2_000;

/** The client repos whose files are kept, the least recently used first. */
const repos = new Map<string, Map<string, Kept>>();
const MAX_REPOS = 4;

function filesOf(repoDir: string): Map<string, Kept> {
  const kept = repos.get(repoDir) ?? new Map<string, Kept>();
  repos.delete(repoDir);
  repos.set(repoDir, kept);
  for (const oldest of repos.keys()) {
    if (repos.size <= MAX_REPOS) {
      break;
    }
    repos.delete(oldest);
  }
  return kept;
}

/** The file's state before it is read, so a write during the read shows as a change next time. */
async function stateOf(path: string): Promise<Omit<Kept, "entry"> | undefined> {
  const found = await stat(path, { bigint: true }).catch(ifMissing(undefined));
  return (
    found && {
      // The ctime catches a write that puts the old size and mtime back.
      signature: [found.ino, found.size, found.mtimeNs, found.ctimeNs].join(":"),
      settled: Date.now() - Number(found.ctimeMs) > SETTLED_AFTER_MS,
    }
  );
}

async function liveFile(
  repoDir: string,
  file: string,
  kept: Map<string, Kept>,
): Promise<LiveFile | undefined> {
  const path = join(repoDir, file);
  const state = await stateOf(path);
  if (state === undefined) {
    kept.delete(file);
    return undefined;
  }
  const before = kept.get(file);
  if (before?.settled === true && before.signature === state.signature) {
    return before.entry;
  }
  const text = await readFile(path, "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    kept.delete(file);
    return undefined;
  }
  // Look again: another request may have kept the same text while this one read it.
  const last = kept.get(file)?.entry;
  const entry = last?.text === text ? last : Object.freeze({ file, text });
  kept.set(file, { entry, ...state });
  return entry;
}

/** The files, each the same object as last time while its text is the same. Skips a missing one. */
export async function liveFiles(repoDir: string, files: readonly string[]): Promise<LiveFile[]> {
  const kept = filesOf(repoDir);
  const read = await Promise.all(files.map(async (file) => liveFile(repoDir, file, kept)));
  return read.filter((entry) => entry !== undefined);
}

/**
 * Every path under a folder of the client repo, relative to that folder. None when there is no such
 * folder. Forgets the files that are gone from it.
 */
export async function namesUnder(repoDir: string, folder: string): Promise<string[]> {
  const names = await readdir(join(repoDir, folder), { recursive: true }).catch(
    ifMissing<string[]>([]),
  );
  const there = new Set(names.map((name) => `${folder}/${name}`));
  const kept = repos.get(repoDir);
  for (const file of kept?.keys() ?? []) {
    if (file.startsWith(`${folder}/`) && !there.has(file)) {
      kept?.delete(file);
    }
  }
  return names;
}

/** Freeze the value and everything in it, since every later request shares it. */
export function deepFreeze(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return;
  }
  Object.freeze(value);
  const parts: unknown[] = Object.values(value);
  for (const part of parts) {
    deepFreeze(part);
  }
}

/**
 * Works a value out once for each file object, and shares it, frozen, until the file changes. When
 * `compute` throws, nothing is kept, so a bad file is reported on every call.
 */
export function perFile<T>(compute: (entry: LiveFile) => T): (entry: LiveFile) => T {
  const kept = new WeakMap<LiveFile, { readonly value: T }>();
  return (entry) => {
    const found = kept.get(entry);
    if (found !== undefined) {
      return found.value;
    }
    const value = compute(entry);
    deepFreeze(value);
    kept.set(entry, { value });
    return value;
  };
}

/**
 * Like perFile, for a value worked out from several files: the last one is shared until a file is
 * changed, added, removed, or moved in the list. It is not frozen, so `compute` returns something
 * its readers can't change.
 */
export function perFiles<T>(
  compute: (files: readonly LiveFile[]) => T,
): (files: readonly LiveFile[]) => T {
  // Held by the first file, so it goes when its repo does.
  const kept = new WeakMap<LiveFile, { readonly files: readonly LiveFile[]; readonly value: T }>();
  return (files) => {
    const [first] = files;
    const last = first && kept.get(first);
    if (last?.files.length === files.length && last.files.every((file, at) => file === files[at])) {
      return last.value;
    }
    const value = compute(files);
    if (first !== undefined) {
      kept.set(first, { files: [...files], value });
    }
    return value;
  };
}
