// The keys admins enter for AI providers and TypeSafe, in the keychain with every other key Dipper
// uses (concept/connections.md#the-keychain). Each is tied to the whole base URL it was entered for,
// path included, since a gateway may serve another account at another path: at any other address it
// is as good as gone. Only server code opens one, to send it.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { aiServerKey, type Config } from "../config.ts";
import { CommandError } from "../errors.ts";
import { sealedRecords, type SealedRecords } from "../keychain/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { WORKSPACE, type Keychain, type KeychainRow } from "../keychain/store.ts";
import { strict } from "../strict.ts";
import { parseBaseUrl } from "./base-url.ts";
import { forgetFile, heldLimitIn, type HeldLimit } from "./held-limit.ts";
import { aiPreset, TYPESAFE } from "../ai-presets.ts";
import { ProviderId, TYPESAFE_ORIGIN, type AiKeyStatus } from "./schemas.ts";

interface NewAiKey {
  readonly provider: string;
  /** The provider's base URL, and the only place the key is ever sent. */
  readonly address: string;
  readonly key: string;
  /** The email of the person who entered it. */
  readonly setBy: string;
  readonly setAt: Date;
}

/** A key to send, and whose it is. */
interface OpenedKey {
  readonly source: AiKeyStatus["source"];
  readonly key?: string | undefined;
}

/** The keys Dipper holds. `address` is the provider's base URL now. */
export interface AiKeys {
  /** Whether this server can keep a key: people sign in to it, and its database is open. */
  readonly canSave: boolean;
  /** Whether the server has a key of its own for the address, whatever is saved over it. */
  readonly hasServerKey: (provider: string, address: string) => boolean;
  readonly status: (provider: string, address: string) => Promise<AiKeyStatus>;
  /**
   * The key to send to the address, for server code only: never in a result, a log, or an error.
   * Undefined where there is none to send, and for a server's Anthropic token that isn't an API
   * key, which pi-ai reads and sends itself while the status says "server".
   */
  readonly open: (provider: string, address: string) => Promise<string | undefined>;
  /** The same key, with where it came from in the same reading: another could replace it between two. */
  readonly openFrom: (provider: string, address: string) => Promise<OpenedKey>;
  readonly save: (key: NewAiKey) => Promise<AiKeyStatus>;
  /** The workspace's limit as it was on the host's key, kept in the data folder. */
  readonly heldLimit: HeldLimit;
  /** Removes the saved key. One that isn't there is already removed. */
  readonly remove: (provider: string) => Promise<void>;
}

/** Four characters of a short key would give too much of it away. */
const SHOWS_ENDING = 12;
const MAX_KEY = 4096;

/** Sealed as one, so the address can't change without the key. */
export const SavedAiKey = Type.Object(
  {
    address: Type.String(),
    key: Type.String({ minLength: 1 }),
    setBy: Type.String(),
    setAt: Type.String(),
  },
  strict,
);
export type SavedAiKey = Static<typeof SavedAiKey>;

/** No MCP server's ID holds a colon, so removing a server never removes a provider's key. */
export const aiKeyRow = (provider: string): KeychainRow => ({
  server: `ai:${provider}`,
  owner: WORKSPACE,
  kind: "ai",
});

/** A copied key without the space around it. Refuses what no header can carry, never quoting it. */
export function cleanKey(text: string): string {
  const key = text.trim();
  if (key === "" || key.length > MAX_KEY || !/^[\x21-\x7e]+$/u.test(key)) {
    throw new CommandError(
      "invalid_input",
      "That doesn't look like an API key. Copy it again, with nothing before or after it.",
    );
  }
  return key;
}

function checkProvider(provider: string): void {
  if (!Value.Check(ProviderId, provider)) {
    throw new CommandError("invalid_input", "That isn't an AI provider's name.");
  }
}

type Found =
  | { readonly state: "none" }
  | { readonly state: "unreadable"; readonly saved?: SavedAiKey }
  | { readonly state: "saved"; readonly saved: SavedAiKey };

/** The provider's saved key, which is for this address or else as good as gone. */
async function findSaved(
  records: SealedRecords,
  provider: string,
  address: string,
): Promise<Found> {
  const found = await records.find(SavedAiKey, aiKeyRow(provider));
  if (found === undefined) {
    return { state: "none" };
  }
  const { record: saved } = found;
  if (saved === undefined) {
    return { state: "unreadable" };
  }
  return { state: saved.address === address ? "saved" : "unreadable", saved };
}

function savedStatus(source: "saved" | "unreadable", saved: SavedAiKey | undefined): AiKeyStatus {
  if (saved === undefined) {
    return { source };
  }
  const { setBy, setAt, key } = saved;
  return { source, setBy, setAt, ...(key.length >= SHOWS_ENDING ? { ending: key.slice(-4) } : {}) };
}

type KeyConfig = Pick<Config, "auth" | "dataDir" | "aiServerKeys" | "decisions">;

/** The key set on the server, which counts only at the provider's own address. */
interface ServerKeys {
  readonly has: (provider: string, address: string) => boolean;
  readonly read: (provider: string) => string | undefined;
}

function serverKeysOf(
  { aiServerKeys = [], decisions }: KeyConfig,
  read: (provider: string) => string | undefined,
): ServerKeys {
  return {
    has: (provider, address) => {
      if (provider === TYPESAFE) {
        return decisions !== undefined && address === TYPESAFE_ORIGIN;
      }
      const preset = aiPreset(provider);
      return preset !== undefined && aiServerKeys.includes(provider) && preset.baseUrl === address;
    },
    read: (provider) => (provider === TYPESAFE ? decisions?.key : read(provider)),
  };
}

export function cannotKeepKeys(): CommandError {
  return new CommandError(
    "not_set_up",
    "Dipper can't keep keys here: it has no sign-in, or can't reach its database. Ask whoever hosts it.",
  );
}

async function saveKey(
  records: SealedRecords,
  { provider, address: typedAddress, key: typed, setBy, setAt }: NewAiKey,
): Promise<AiKeyStatus> {
  checkProvider(provider);
  const key = cleanKey(typed);
  const address = parseBaseUrl(typedAddress);
  const saved: SavedAiKey = { address, key, setBy, setAt: setAt.toISOString() };
  await records.write(aiKeyRow(provider), SavedAiKey, saved);
  return savedStatus("saved", saved);
}

/** Where saved keys are, on a server people sign in to while its database is open. */
const recordsIn = (
  { auth }: Pick<Config, "auth">,
  keychain: Keychain | undefined,
): SealedRecords | undefined =>
  auth === undefined || keychain === undefined
    ? undefined
    : sealedRecords(keychain, sealWith(auth.secret));

const finderIn =
  ({ auth }: Pick<Config, "auth">, records: SealedRecords | undefined) =>
  async (provider: string, address: string): Promise<Found> => {
    checkProvider(provider);
    if (records !== undefined) {
      return findSaved(records, provider, address);
    }
    // Without its database Dipper can't tell whether a key is saved, so the host's isn't used either.
    return { state: auth === undefined ? "none" : "unreadable" };
  };

interface AiKeyOptions {
  /** The stored one. A key here takes a real sign-in to save, so the picker changes nothing. */
  readonly keychain?: Keychain | undefined;
  /** Reads a key set on the server. Tests pass a stand-in. */
  readonly serverKey?: (provider: string) => string | undefined;
}

/**
 * The keys this server holds. A saved key comes first. A saved key that can't be used doesn't give
 * way to the server's: the page says to enter it again or remove it.
 */
export function aiKeysOf(
  config: KeyConfig,
  { keychain, serverKey = aiServerKey }: AiKeyOptions = {},
): AiKeys {
  const { auth, dataDir } = config;
  const records = recordsIn(config, keychain);
  const server = serverKeysOf(config, serverKey);
  /** Says when the server's own key waits behind the saved one. */
  const overServer = (provider: string, address: string, status: AiKeyStatus): AiKeyStatus =>
    server.has(provider, address) ? { ...status, hostKeyBehind: true } : status;
  /** The file an earlier Dipper kept this key in goes with it (saved-files.ts). */
  const forgetOld = async (provider: string) => forgetFile(dataDir, `${provider}.json`);
  const find = finderIn(config, records);
  const openFrom = async (provider: string, baseUrl: string): Promise<OpenedKey> => {
    const address = parseBaseUrl(baseUrl);
    const found = await find(provider, address);
    if (found.state !== "none") {
      return found.state === "saved"
        ? { source: "saved", key: found.saved.key }
        : { source: "unreadable" };
    }
    return server.has(provider, address)
      ? { source: "server", key: server.read(provider) }
      : { source: "none" };
  };
  return {
    canSave: records !== undefined,
    hasServerKey: (provider, address) => server.has(provider, parseBaseUrl(address)),
    status: async (provider, baseUrl) => {
      const address = parseBaseUrl(baseUrl);
      const found = await find(provider, address);
      if (found.state !== "none") {
        return overServer(provider, address, savedStatus(found.state, found.saved));
      }
      return { source: server.has(provider, address) ? "server" : "none" };
    },
    open: async (provider, baseUrl) => (await openFrom(provider, baseUrl)).key,
    openFrom,
    save: async (key) => {
      if (records === undefined) {
        throw cannotKeepKeys();
      }
      const status = await saveKey(records, key);
      await forgetOld(key.provider);
      return overServer(key.provider, parseBaseUrl(key.address), status);
    },
    heldLimit: heldLimitIn(dataDir),
    remove: async (provider) => {
      checkProvider(provider);
      if (records !== undefined) {
        await records.remove(aiKeyRow(provider));
        await forgetOld(provider);
      } else if (auth !== undefined) {
        throw cannotKeepKeys();
      }
    },
  };
}
