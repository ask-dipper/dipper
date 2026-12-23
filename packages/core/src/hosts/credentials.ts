// The hosted Dippers a person signed their CLI in to, kept on their own computer in
// ~/.config/dipper/credentials.json (concept/commands.md#the-cli). Each credential acts as the
// person, so only they can read the file and nothing prints one.
import { randomUUID } from "node:crypto";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { privateDirectory, readPrivateText } from "../private-files.ts";
import { ifMissing } from "../repo/files.ts";

const FILE = "credentials.json";

const SavedHost = Type.Object({
  /** The Dipper's address, such as https://dipper.example. */
  url: Type.String(),
  /** A short name for it, which --host takes too. */
  name: Type.Optional(Type.String()),
  token: Type.String({ minLength: 1 }),
  scope: Type.Enum(["read", "write"]),
  /** Who signed in, as the server said. */
  email: Type.Optional(Type.String()),
  signedInAt: Type.String(),
});
/** One Dipper the CLI is signed in to. */
export type SavedHost = Static<typeof SavedHost>;

const SavedHosts = Type.Object({
  /** The address commands go to when none is named. */
  current: Type.Optional(Type.String()),
  hosts: Type.Array(SavedHost),
});
/** Every Dipper the CLI is signed in to, and the one it uses. */
export type SavedHosts = Static<typeof SavedHosts>;

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      // The parser's message can quote the file, which holds credentials.
      return undefined;
    }
    throw error;
  }
}

/** What the file holds, or no hosts when there is none. */
export async function readHosts(configDir: string): Promise<SavedHosts> {
  const path = join(configDir, FILE);
  const text = await readPrivateText(path).catch(ifMissing(undefined));
  if (text === undefined) {
    return { hosts: [] };
  }
  const value = parsed(text);
  if (!Value.Check(SavedHosts, value)) {
    throw new Error(`${path} isn't a file Dipper wrote. Delete it, then run dipper login again.`);
  }
  return value;
}

async function writeHosts(configDir: string, saved: SavedHosts): Promise<void> {
  await privateDirectory(configDir);
  // Renamed into place, so another command never reads half a file.
  const draft = join(configDir, `${FILE}.${randomUUID()}`);
  await writeFile(draft, `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await rename(draft, join(configDir, FILE));
}

/** Keeps the sign-in, in place of any at the same address, and uses it from now on. */
export async function saveHost(configDir: string, host: SavedHost): Promise<void> {
  const { hosts } = await readHosts(configDir);
  const others = hosts
    .filter(({ url }) => url !== host.url)
    // A name points at one Dipper, the last to take it.
    .map(({ name, ...rest }) =>
      name === undefined || name === host.name ? rest : { name, ...rest },
    );
  await writeHosts(configDir, { current: host.url, hosts: [...others, host] });
}

/** Sends commands to this saved address from now on. */
export async function useHost(configDir: string, url: string): Promise<void> {
  const { hosts } = await readHosts(configDir);
  await writeHosts(configDir, { current: url, hosts });
}

/** Forgets the sign-in at this address. The next command names a host, or the only one left. */
export async function removeHost(configDir: string, url: string): Promise<void> {
  const { current, hosts } = await readHosts(configDir);
  const left = hosts.filter((host) => host.url !== url);
  const next = current === url && left.length === 1 ? left[0]?.url : current;
  await writeHosts(configDir, {
    ...(next === undefined || next === url ? {} : { current: next }),
    hosts: left,
  });
}
