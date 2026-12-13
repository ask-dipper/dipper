// The only credential bytes Dipper handles are the ones a person is saving. Status reads
// the private note, never the settings file Pipelines uses.
import { constants, type Stats } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { CommandError } from "../errors.ts";
import { encryptSettings } from "./encrypt.ts";
import { ifMissing } from "../repo/files.ts";

/** Sharing is explicit. Only the operator's dedicated Dagster group gets read access. */
function sharingGroup(folder: Stats | undefined): number | undefined {
  if (folder === undefined) {
    return undefined;
  }
  if (!folder.isDirectory()) {
    throw new CommandError("invalid_file", "Use a real directory for source credentials.");
  }
  if ((folder.mode & 0o2000) === 0) {
    if ((folder.mode & 0o022) !== 0) {
      throw new CommandError(
        "invalid_file",
        "Only the owner may write the source credentials folder.",
      );
    }
    return undefined;
  }
  if ((folder.mode & 0o7777) !== 0o2750) {
    throw new CommandError(
      "invalid_file",
      "The source credentials folder must have mode 2750 to share keys with Dagster’s group.",
    );
  }
  return folder.gid;
}

async function regularFile(path: string): Promise<Stats | undefined> {
  const entry = await lstat(path).catch(ifMissing(undefined));
  if (entry !== undefined && (!entry.isFile() || entry.nlink !== 1)) {
    throw new CommandError(
      "invalid_file",
      "A source key and its note must each be a regular file without links.",
    );
  }
  return entry;
}

/** Check both destinations before changing either. Neither the contract nor a link can redirect a note. */
async function locations(settingsDir: string, file: string) {
  if (!/^[a-z][a-z0-9_]*\.json$/u.test(file)) {
    throw new CommandError("invalid_file", "Expected a single source settings filename.");
  }
  const folder = resolve(settingsDir);
  const group = sharingGroup(await lstat(folder).catch(ifMissing(undefined)));
  const notes = join(folder, ".dipper");
  const directory = await lstat(notes).catch(ifMissing(undefined));
  if (directory !== undefined && (!directory.isDirectory() || (directory.mode & 0o077) !== 0)) {
    throw new CommandError(
      "invalid_file",
      "The .dipper notes folder must be a private directory with mode 0700.",
    );
  }
  const key = join(folder, file);
  const note = join(notes, file);
  const before = await regularFile(key);
  await regularFile(note);
  return { group, key, note, notes, before };
}

/** Discover only needs presence. Apply the same checks without opening a key or its private note. */
export async function credentialExists(settingsDir: string, file: string): Promise<boolean> {
  return (await locations(settingsDir, file)).before !== undefined;
}

/** A developer may save a named key before its connection is in client.yaml. */
export async function credentialFiles(settingsDir: string): Promise<string[]> {
  const folder = resolve(settingsDir);
  sharingGroup(await lstat(folder).catch(ifMissing(undefined)));
  const entries = await readdir(folder, { withFileTypes: true }).catch(ifMissing([]));
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

/** A missing note is normal for an operator-provided key. */
export async function credentialNote(
  settingsDir: string,
  file: string,
): Promise<{ set: boolean; text: string | undefined }> {
  const { note, before } = await locations(settingsDir, file);
  if (before === undefined) {
    return { set: false, text: undefined };
  }
  const handle = await open(note, constants.O_RDONLY | constants.O_NOFOLLOW).catch(
    ifMissing(undefined),
  );
  try {
    return { set: true, text: await handle?.readFile("utf8") };
  } finally {
    await handle?.close();
  }
}

/** Stage a complete key with the final permissions before publishing it by rename. */
async function stageKey(path: string, text: string, group: number | undefined): Promise<void> {
  const mode = group === undefined ? 0o600 : 0o640;
  await writeFile(path, text, { mode: 0o600, flag: "wx" });
  await chmod(path, mode);
  const saved = await lstat(path);
  if ((saved.mode & 0o777) !== mode || (group !== undefined && saved.gid !== group)) {
    throw new CommandError("invalid_file", "Could not safely set the source key permissions.");
  }
}

/** Stage the note privately too, without ever writing through an existing file. */
export async function saveCredential(
  settingsDir: string,
  file: string,
  settings: object,
  metadata: string,
  pipeHosts?: readonly string[],
): Promise<void> {
  const { group, before, key, notes, note } = await locations(settingsDir, file);
  if (group === undefined && before !== undefined && (before.mode & 0o077) !== 0) {
    throw new CommandError(
      "invalid_file",
      `Set up the folder for Dagster group access before replacing the shared key in ${file}.`,
    );
  }
  const text = await encryptSettings(settingsDir, file, settings, pipeHosts);
  await mkdir(notes, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(settingsDir, ".pending-key-"));
  try {
    const staged = join(staging, file);
    const stagedNote = join(staging, "note");
    await stageKey(staged, text, group);
    await writeFile(stagedNote, metadata, { mode: 0o600, flag: "wx" });
    // If interrupted between renames, no old host confirmation can apply to a new key.
    await rm(note, { force: true });
    await rename(staged, key);
    await rename(stagedNote, note);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** A file that isn't there is already removed. */
export async function removeKey(settingsDir: string, file: string): Promise<void> {
  const { key, note } = await locations(settingsDir, file);
  await rm(key, { force: true });
  await rm(note, { force: true });
}
