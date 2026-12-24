// Dipper Connectors publishes this exact format in contract.json. Never select an algorithm or a path
// from the contract. Only ingestion has the private key.
import { createPublicKey, type KeyObject } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CompactEncrypt } from "jose";
import { CommandError } from "../errors.ts";

const PUBLIC_KEY = "source-settings.pub";
const HEADER = { typ: "source-settings-v1+jwe", alg: "RSA-OAEP-256", enc: "A256GCM" };
const KEY_BITS = [3072, 4096];
const MAX_PAYLOAD = 48 * 1024;

/** Refuses only a save, so a key's status and removal still work. */
export function requireEncryption(encryption: unknown): void {
  const supported = {
    format: "compact-jwe-v1",
    public_key: PUBLIC_KEY,
    rsa_bits: KEY_BITS,
    protected: HEADER,
    max_payload_bytes: MAX_PAYLOAD,
    pipe_hosts: "required-for-client-pipes",
  };
  if (!isDeepStrictEqual(encryption, supported)) {
    throw new CommandError(
      "not_set_up",
      "The pinned Dipper Connectors reads source keys in a format this Dipper can't write. Upgrade Dipper before saving a key.",
    );
  }
}

function missingKey(): CommandError {
  return new CommandError(
    "not_set_up",
    `Have the operator prepare ${PUBLIC_KEY} with Dipper Connectors before saving a source key.`,
  );
}

function parseKey(pem: string): KeyObject {
  const key = createPublicKey(pem);
  if (
    key.asymmetricKeyType !== "rsa" ||
    !KEY_BITS.includes(key.asymmetricKeyDetails?.modulusLength ?? 0) ||
    key.export({ type: "spki", format: "pem" }) !== pem
  ) {
    throw missingKey();
  }
  return key;
}

async function publicKey(folder: string): Promise<KeyObject> {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const handle = await open(join(folder, PUBLIC_KEY), flags);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o022) !== 0 || info.size > 4096) {
      throw missingKey();
    }
    const pem = await handle.readFile("utf8");
    if (!pem.startsWith("-----BEGIN PUBLIC KEY-----\n")) {
      throw missingKey();
    }
    return parseKey(pem);
  } finally {
    await handle.close();
  }
}

/** Ingestion checks the filename and, for a custom pipe, the confirmed hosts at run time. */
export async function encryptSettings(
  folder: string,
  file: string,
  settings: object,
  pipeHosts?: readonly string[],
): Promise<string> {
  const payload = Buffer.from(JSON.stringify({ file, settings, pipe_hosts: pipeHosts }));
  if (payload.byteLength > MAX_PAYLOAD) {
    throw new CommandError(
      "invalid_input",
      "The source credentials exceed the 48 KiB encrypted settings limit.",
    );
  }
  try {
    const key = await publicKey(folder);
    const compact = await new CompactEncrypt(payload).setProtectedHeader(HEADER).encrypt(key);
    return `${JSON.stringify({ $jwe: compact })}\n`;
  } catch {
    // Do not pass PEM parser or encryption errors through the command response.
    throw missingKey();
  }
}
