// An AI provider's key as a Dipper before the keychain saved it, a file in its data folder.
import { hkdfSync } from "node:crypto";
import { CompactEncrypt } from "jose";

export const KEY = "sk-made-up-key-1234";
export const NOTE = { setBy: "sam@acme.com", setAt: "2026-12-01T10:00:00.000Z" };
export const SECRET = "a sign-in secret of 32 characters";

export async function oldFile(provider: string, address: string, secret = SECRET): Promise<string> {
  const sealed = await new CompactEncrypt(
    new TextEncoder().encode(JSON.stringify({ provider, address, key: KEY })),
  )
    .setProtectedHeader({ typ: "dipper-ai-key-v1+jwe", alg: "dir", enc: "A256GCM" })
    .encrypt(new Uint8Array(hkdfSync("sha256", secret, "", "dipper-ai-keys-v1", 32)));
  return JSON.stringify({ note: { ...NOTE, address, ending: "1234" }, sealed });
}
