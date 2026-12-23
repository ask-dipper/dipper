// The AI provider keys admins save in Settings (concept/models-and-usage.md#setting-up-chat): one
// file only Dipper's account can read, in the workspace's data folder, outside the client repo and
// what Cube mounts. Only the agent's requests read a key back.
import { join } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { inTurn } from "../in-turn.ts";
import { readPrivateText, writePrivateText } from "../private-files.ts";
import { ifMissing } from "../repo/files.ts";
import { AiProviderId } from "./schema.ts";

const SavedKey = Type.Object({
  key: Type.String({ minLength: 1 }),
  setBy: Type.String(),
  setAt: Type.String(),
});
const SavedKeys = Type.Partial(
  Type.Object({
    openai: SavedKey,
    anthropic: SavedKey,
    openrouter: SavedKey,
    fireworks: SavedKey,
  }),
);
type SavedKeys = Static<typeof SavedKeys>;

type KeyNote = Omit<Static<typeof SavedKey>, "key">;

export interface AiKeys {
  /** The provider's key, for a request to it. Any provider may be asked about. */
  readonly read: (provider: string) => Promise<string | undefined>;
  /** Who saved the provider's key and when, never the key. */
  readonly note: (provider: AiProviderId) => Promise<KeyNote | undefined>;
  readonly save: (provider: AiProviderId, key: string, note: KeyNote) => Promise<void>;
  readonly remove: (provider: AiProviderId) => Promise<void>;
}

/** The parser's own message can quote the file, so it goes no further. */
const unreadable = (): CommandError =>
  new CommandError(
    "invalid_file",
    "The saved AI provider keys can't be read. Ask whoever hosts Dipper to remove ai/keys.json from its data folder, then save the key again.",
  );

function parsedKeys(text: string): SavedKeys {
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    throw unreadable();
  }
  if (!Value.Check(SavedKeys, saved)) {
    throw unreadable();
  }
  return saved;
}

/** Keys in the data folder. Each read is fresh, so a new or removed key counts from the next request. */
export function fileAiKeys(dataDir: string): AiKeys {
  const file = join(dataDir, "ai", "keys.json");
  const all = async (): Promise<SavedKeys> => {
    const text = await readPrivateText(file).catch(ifMissing(undefined));
    return text === undefined ? {} : parsedKeys(text);
  };
  const change = async (edit: (keys: SavedKeys) => SavedKeys): Promise<void> =>
    inTurn(`ai-keys:${file}`, undefined, async () => {
      await writePrivateText(file, JSON.stringify(edit(await all())));
    });
  return {
    read: async (provider) =>
      Value.Check(AiProviderId, provider) ? (await all())[provider]?.key : undefined,
    note: async (provider) => {
      const saved = (await all())[provider];
      return saved === undefined ? undefined : { setBy: saved.setBy, setAt: saved.setAt };
    },
    save: async (provider, key, note) =>
      change((keys) => ({ ...keys, [provider]: { key, ...note } })),
    remove: async (provider) =>
      change((keys) => {
        const { [provider]: _removed, ...rest } = keys;
        return rest;
      }),
  };
}
