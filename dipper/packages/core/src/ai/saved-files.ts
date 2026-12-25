// The AI keys a Dipper before this one saved, each a file in its data folder. Updating the database
// copies them into the keychain once, so nobody enters one again (tables/changes.ts). A file stays
// until its key is replaced or removed, so going back to that Dipper still finds it.
import { hkdfSync } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { compactDecrypt } from "jose";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Config } from "../config.ts";
import { ifMissing } from "../errors.ts";
import { parsedJson } from "../json.ts";
import { sealWith } from "../keychain/seal.ts";
import type { KeychainRow } from "../keychain/store.ts";
import { readPrivateText, restrictDirectory } from "../private-files.ts";
import { AI_FOLDER } from "./held-limit.ts";
import type { SavedAiKey } from "./keys.ts";
import { aiKeyRow } from "./keys.ts";
import { ProviderId } from "./schemas.ts";

const HEADER = { typ: "dipper-ai-key-v1+jwe", alg: "dir", enc: "A256GCM" };
const KEY_USE = "dipper-ai-keys-v1";
const ENDING = ".json";

const KeyFile = Type.Object({
  note: Type.Object({ setBy: Type.String(), setAt: Type.String() }),
  sealed: Type.String(),
});
const Sealed = Type.Object({ provider: Type.String(), address: Type.String(), key: Type.String() });

function parsedAs<const T extends TSchema>(schema: T, text: string): Static<T> | undefined {
  const value = parsedJson(text);
  return Value.Check(schema, value) ? value : undefined;
}

async function unsealed(sealed: string, secret: string): Promise<string | undefined> {
  const key = new Uint8Array(hkdfSync("sha256", secret, "", KEY_USE, 32));
  try {
    const { plaintext, protectedHeader } = await compactDecrypt(sealed, key, {
      keyManagementAlgorithms: [HEADER.alg],
      contentEncryptionAlgorithms: [HEADER.enc],
    });
    return protectedHeader.typ === HEADER.typ ? new TextDecoder().decode(plaintext) : undefined;
  } catch {
    // The secret changed since, or the file did.
    return undefined;
  }
}

/** The key in the file, or undefined for one that doesn't open or was another provider's. */
async function keyIn(
  text: string,
  provider: string,
  secret: string,
): Promise<SavedAiKey | undefined> {
  const file = parsedAs(KeyFile, text);
  const opened = file === undefined ? undefined : await unsealed(file.sealed, secret);
  const sealed = opened === undefined ? undefined : parsedAs(Sealed, opened);
  if (file === undefined || sealed?.provider !== provider) {
    return undefined;
  }
  const { address, key } = sealed;
  return { address, key, setBy: file.note.setBy, setAt: file.note.setAt };
}

export interface SealedRow {
  readonly row: KeychainRow;
  readonly sealed: string;
}

/**
 * Each key as the keychain keeps it. One that doesn't open is copied as it is, so it still says to
 * enter the key again and never gives way to the host's.
 */
export async function savedAiKeys({
  auth,
  dataDir,
}: Pick<Config, "auth" | "dataDir">): Promise<readonly SealedRow[]> {
  if (auth === undefined || dataDir === undefined) {
    return [];
  }
  const folder = join(dataDir, AI_FOLDER);
  const names = await restrictDirectory(folder)
    .then(async () => readdir(folder))
    .catch(ifMissing([]));
  const { seal } = sealWith(auth.secret);
  // The held limit is in the folder too, and stays there.
  const providers = names
    .filter((name) => name.endsWith(ENDING))
    .map((name) => name.slice(0, -ENDING.length))
    .filter((name) => Value.Check(ProviderId, name));
  return Promise.all(
    providers.map(async (provider) => {
      const text = await readPrivateText(join(folder, `${provider}${ENDING}`));
      const found = await keyIn(text, provider, auth.secret);
      const row = aiKeyRow(provider);
      return { row, sealed: found === undefined ? text : seal(row, JSON.stringify(found)) };
    }),
  );
}
