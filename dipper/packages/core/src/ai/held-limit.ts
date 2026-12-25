// The workspace's spending limit as it was when Dipper last ran on the host's AI key
// (concept/models-and-usage.md#caps). Admins raise the limit freely on the workspace's own key. While
// the host hasn't said what they pay for, that limit is all that protects theirs, so it still holds
// for every request on the host's key, and Dipper goes back to that key only once the limit is no
// higher than this. It is kept in the server's data folder, where no command shows or changes it.
import { randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError, ifMissing } from "../errors.ts";
import { parsedJson } from "../json.ts";
import { privateDirectory, readPrivateText, restrictDirectory } from "../private-files.ts";
import { strict } from "../strict.ts";

/** The folder that also held AI keys before they moved to the keychain (saved-files.ts). */
export const AI_FOLDER = "ai-keys";
const FILE = "_workspace-limit.json";

/** Removes a file in the folder, or the link in its place. Refuses a folder that is itself a link. */
export async function forgetFile(dataDir: string | undefined, name: string): Promise<void> {
  if (dataDir !== undefined) {
    const folder = join(dataDir, AI_FOLDER);
    await restrictDirectory(folder)
      .then(async () => rm(join(folder, name), { force: true }))
      .catch(ifMissing(undefined));
  }
}

const Held = Type.Object({ usd: Type.Union([Type.Number({ minimum: 0 }), Type.Null()]) }, strict);

export interface HeldLimit {
  /**
   * The limit in US dollars a month, null for none, undefined when nothing is held, or `unreadable`
   * for a damaged file, which must not pass for nothing held.
   */
  readonly read: () => Promise<number | null | undefined | "unreadable">;
  readonly keep: (usd: number | null) => Promise<void>;
  readonly forget: () => Promise<void>;
}

/** Writes the whole file beside its place, then moves it there, which replaces a link itself. */
async function writeWhole(folder: string, text: string): Promise<void> {
  await privateDirectory(folder);
  const pending = join(folder, `.pending-${randomUUID()}`);
  try {
    const file = await open(pending, "wx", 0o600);
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(pending, join(folder, FILE));
  } finally {
    await rm(pending, { force: true });
  }
}

/** The file's text, empty for one behind a link, or undefined where there is none. */
async function textIn(folder: string): Promise<string | undefined> {
  const missing = Symbol("missing");
  const read = async () => {
    await restrictDirectory(folder);
    return readPrivateText(join(folder, FILE));
  };
  const text = await read()
    .catch(ifMissing(missing))
    .catch(() => "");
  return typeof text === "string" ? text : undefined;
}

/** The held limit in the server's data folder. Without one, there is nowhere to keep it. */
export function heldLimitIn(dataDir: string | undefined): HeldLimit {
  const folder = dataDir === undefined ? undefined : join(dataDir, AI_FOLDER);
  return {
    read: async () => {
      const text = folder === undefined ? undefined : await textIn(folder);
      if (text === undefined) {
        return undefined;
      }
      const said = parsedJson(text);
      return Value.Check(Held, said) ? said.usd : "unreadable";
    },
    keep: async (usd) => {
      if (folder === undefined) {
        throw new CommandError(
          "not_set_up",
          "Dipper has no data folder to keep your host's workspace limit in. Ask your host to set one up before you change it.",
        );
      }
      await writeWhole(folder, `${JSON.stringify({ usd })}\n`);
    },
    forget: async () => forgetFile(dataDir, FILE),
  };
}
