// The keys admins enter for AI providers and TypeSafe. Each is sealed under a key made from the
// server's sign-in secret, in the stack's data folder and never the client repo, and is tied to
// the whole base URL it was entered for, path included, since a gateway may serve another account at
// another path: at any other address it is as good as gone. Only server code opens one, to send it.
import { hkdfSync, randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { compactDecrypt, CompactEncrypt } from "jose";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { aiServerKey, type Config } from "../config.ts";
import { CommandError } from "../errors.ts";
import { privateDirectory, readPrivateText, restrictDirectory } from "../private-files.ts";
import { ifMissing } from "../repo/files.ts";
import { strict } from "../strict.ts";
import { parseBaseUrl } from "./base-url.ts";
import { heldLimitIn, type HeldLimit } from "./held-limit.ts";
import { aiPreset } from "./presets.ts";
import { ProviderId, TYPESAFE, type AiKeyStatus } from "./schemas.ts";

/** Where TypeSafe's key goes. */
export const TYPESAFE_ORIGIN = "https://api.typesafe.ai";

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
  /** Whether this server can keep a key: it has a sign-in secret and a data folder. */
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
  /** The workspace's limit as it was on the host's key, kept beside the keys that replaced it. */
  readonly heldLimit: HeldLimit;
  /** Removes the saved key. One that isn't there is already removed. */
  readonly remove: (provider: string) => Promise<void>;
}

const HEADER = { typ: "dipper-ai-key-v1+jwe", alg: "dir", enc: "A256GCM" };
const KEY_USE = "dipper-ai-keys-v1";

/** Four characters of a short key would give too much of it away. */
const SHOWS_ENDING = 12;
const MAX_KEY = 4096;

/** What the file says in the open, for the page to show. */
const Note = Type.Object(
  {
    setBy: Type.String(),
    setAt: Type.String(),
    address: Type.String(),
    ending: Type.Optional(Type.String({ maxLength: 4 })),
  },
  strict,
);
type Note = Static<typeof Note>;

const KeyFile = Type.Object({ note: Note, sealed: Type.String() }, strict);

/** What the seal holds. The provider and address are in it so a file can't be moved or edited. */
const Sealed = Type.Object(
  { provider: Type.String(), address: Type.String(), key: Type.String({ minLength: 1 }) },
  strict,
);

type Saved =
  | { readonly state: "none" }
  | { readonly state: "unreadable"; readonly note?: Note }
  | { readonly state: "saved"; readonly note: Note; readonly key: string };

/** The text as JSON of this shape, or undefined. The parser's error would quote the text. */
function parseJson<const T extends TSchema>(schema: T, text: string): Static<T> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return Value.Check(schema, value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function sealingKey(secret: string): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", secret, "", KEY_USE, 32));
}

async function unseal(sealed: string, secret: Uint8Array): Promise<string | undefined> {
  try {
    const { plaintext, protectedHeader } = await compactDecrypt(sealed, secret, {
      keyManagementAlgorithms: [HEADER.alg],
      contentEncryptionAlgorithms: [HEADER.enc],
    });
    return protectedHeader.typ === HEADER.typ ? new TextDecoder().decode(plaintext) : undefined;
  } catch {
    // The secret changed, or the file did. Either way the person enters the key again.
    return undefined;
  }
}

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

/** Writes the whole file beside its place, then moves it there, which replaces a link itself. */
async function writeKeyFile(folder: string, provider: string, text: string): Promise<void> {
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
    await rename(pending, join(folder, `${provider}.json`));
  } finally {
    await rm(pending, { force: true });
  }
}

/** A key file's text. A link, or a folder that is one, is never followed, and reads as unreadable. */
async function keyFileText(folder: string, provider: string): Promise<string | undefined> {
  const missing = Symbol("missing");
  const read = async () => {
    await restrictDirectory(folder);
    return readPrivateText(join(folder, `${provider}.json`));
  };
  const text = await read()
    .catch(ifMissing(missing))
    .catch(() => "");
  return typeof text === "string" ? text : undefined;
}

/** Removes the file, or the link in its place. Refuses a folder that is itself a link. */
async function removeKeyFile(folder: string, provider: string): Promise<void> {
  const remove = async () => {
    await restrictDirectory(folder);
    await rm(join(folder, `${provider}.json`), { force: true });
  };
  await remove().catch(ifMissing(undefined));
}

interface Vault {
  readonly folder: string;
  readonly secret: Uint8Array;
}

/** The provider's saved key, when it opens and belongs to this provider at this address. */
async function readSaved(vault: Vault, provider: string, address: string): Promise<Saved> {
  const text = await keyFileText(vault.folder, provider);
  if (text === undefined) {
    return { state: "none" };
  }
  const file = parseJson(KeyFile, text);
  if (file === undefined) {
    return { state: "unreadable" };
  }
  const { note } = file;
  const opened = await unseal(file.sealed, vault.secret);
  const sealed = opened === undefined ? undefined : parseJson(Sealed, opened);
  const fits =
    sealed?.provider === provider && sealed.address === address && note.address === sealed.address;
  return fits ? { state: "saved", note, key: sealed.key } : { state: "unreadable", note };
}

function savedStatus(source: "saved" | "unreadable", note: Note | undefined): AiKeyStatus {
  if (note === undefined) {
    return { source };
  }
  const { setBy, setAt, ending } = note;
  return { source, setBy, setAt, ...(ending === undefined ? {} : { ending }) };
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
    "This Dipper can't keep keys yet. Whoever hosts it must set up sign-in and a data folder first.",
  );
}

async function saveKey(
  vault: Vault,
  { provider, address: typedAddress, key: typed, setBy, setAt }: NewAiKey,
): Promise<AiKeyStatus> {
  checkProvider(provider);
  const key = cleanKey(typed);
  const address = parseBaseUrl(typedAddress);
  const payload = new TextEncoder().encode(JSON.stringify({ provider, address, key }));
  const sealed = await new CompactEncrypt(payload).setProtectedHeader(HEADER).encrypt(vault.secret);
  const note: Note = {
    setBy,
    setAt: setAt.toISOString(),
    address,
    ...(key.length >= SHOWS_ENDING ? { ending: key.slice(-4) } : {}),
  };
  await writeKeyFile(vault.folder, provider, `${JSON.stringify({ note, sealed })}\n`);
  return savedStatus("saved", note);
}

/** No provider's name starts with an underscore, so this file is never one's key. */
const HELD_LIMIT = "_workspace-limit";

function heldLimitBeside(folder: string | undefined): HeldLimit {
  return heldLimitIn(
    folder === undefined
      ? undefined
      : {
          read: async () => {
            const text = await keyFileText(folder, HELD_LIMIT);
            return text === undefined ? undefined : { said: parseJson(Type.Unknown(), text) };
          },
          write: async (text) => writeKeyFile(folder, HELD_LIMIT, text),
          forget: async () => removeKeyFile(folder, HELD_LIMIT),
        },
  );
}

/**
 * The keys this server holds. A saved key comes first. A saved key that can't be used doesn't give
 * way to the server's: the page says to enter it again or remove it. `serverKey` reads a key set
 * on the server, and tests pass a stand-in.
 */
export function aiKeysOf(
  config: KeyConfig,
  { serverKey = aiServerKey }: { serverKey?: (provider: string) => string | undefined } = {},
): AiKeys {
  const { auth, dataDir } = config;
  const folder = dataDir === undefined ? undefined : join(dataDir, "ai-keys");
  const vault =
    auth === undefined || folder === undefined
      ? undefined
      : { folder, secret: sealingKey(auth.secret) };
  const server = serverKeysOf(config, serverKey);
  /** Says when the server's own key waits behind the saved one. */
  const overServer = (provider: string, address: string, status: AiKeyStatus): AiKeyStatus =>
    server.has(provider, address) ? { ...status, hostKeyBehind: true } : status;
  const saved = async (provider: string, address: string): Promise<Saved> => {
    checkProvider(provider);
    return vault === undefined ? { state: "none" } : readSaved(vault, provider, address);
  };
  const openFrom = async (provider: string, baseUrl: string): Promise<OpenedKey> => {
    const address = parseBaseUrl(baseUrl);
    const found = await saved(provider, address);
    if (found.state !== "none") {
      return found.state === "saved"
        ? { source: "saved", key: found.key }
        : { source: "unreadable" };
    }
    return server.has(provider, address)
      ? { source: "server", key: server.read(provider) }
      : { source: "none" };
  };
  return {
    canSave: vault !== undefined,
    hasServerKey: (provider, address) => server.has(provider, parseBaseUrl(address)),
    status: async (provider, baseUrl) => {
      const address = parseBaseUrl(baseUrl);
      const found = await saved(provider, address);
      if (found.state !== "none") {
        return overServer(provider, address, savedStatus(found.state, found.note));
      }
      return { source: server.has(provider, address) ? "server" : "none" };
    },
    open: async (provider, baseUrl) => (await openFrom(provider, baseUrl)).key,
    openFrom,
    save: async (key) => {
      if (vault === undefined) {
        throw cannotKeepKeys();
      }
      const status = await saveKey(vault, key);
      return overServer(key.provider, parseBaseUrl(key.address), status);
    },
    heldLimit: heldLimitBeside(folder),
    remove: async (provider) => {
      checkProvider(provider);
      if (folder !== undefined) {
        await removeKeyFile(folder, provider);
      }
    },
  };
}
