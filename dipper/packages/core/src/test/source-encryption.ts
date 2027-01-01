// A fresh, in-memory key pair stands in for the two separately deployed services.
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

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
