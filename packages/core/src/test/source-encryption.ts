// A fresh, in-memory key pair stands in for the two separately deployed services.
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { compactDecrypt } from "jose";
import { expect } from "bun:test";

export const ENCRYPTION = {
  format: "compact-jwe-v1",
  public_key: "source-settings.pub",
  rsa_bits: [3072, 4096],
  protected: { typ: "source-settings-v1+jwe", alg: "RSA-OAEP-256", enc: "A256GCM" },
  max_payload_bytes: 49_152,
  pipe_hosts: "required-for-client-pipes",
};

let keys: { publicKey: KeyObject; privateKey: KeyObject } | undefined;
function pair() {
  keys ??= generateKeyPairSync("rsa", { modulusLength: 3072 });
  return keys;
}

export async function prepareSettings(folder: string): Promise<void> {
  await mkdir(folder, { mode: 0o700 });
  const pem = pair().publicKey.export({ type: "spki", format: "pem" });
  await writeFile(join(folder, ENCRYPTION.public_key), pem, { mode: 0o640 });
}

export async function expectEncrypted(
  file: string,
  settings: object,
  pipeHosts?: readonly string[],
): Promise<void> {
  const stored: unknown = JSON.parse(await readFile(file, "utf8"));
  if (
    typeof stored !== "object" ||
    stored === null ||
    !("$jwe" in stored) ||
    typeof stored.$jwe !== "string"
  ) {
    throw new Error("Missing encrypted settings");
  }
  expect(Object.keys(stored)).toEqual(["$jwe"]);
  const { protectedHeader, plaintext } = await compactDecrypt(stored.$jwe, pair().privateKey, {
    keyManagementAlgorithms: ["RSA-OAEP-256"],
    contentEncryptionAlgorithms: ["A256GCM"],
  });
  expect(protectedHeader).toEqual(ENCRYPTION.protected);
  expect(JSON.parse(new TextDecoder().decode(plaintext))).toEqual({
    file: basename(file),
    settings,
    ...(pipeHosts === undefined ? {} : { pipe_hosts: pipeHosts }),
  });
}
