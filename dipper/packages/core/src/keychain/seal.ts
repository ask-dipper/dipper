// Seals what the keychain keeps, so a copy of the database alone holds no usable key or sign-in
// (concept/connections.md#the-keychain).
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { KeychainRow } from "./store.ts";

/** Made when the keychain held only MCP servers' keys. Another name would open none of them. */
const KEY_DOMAIN = "dipper:mcp-credentials:v1";
const CIPHER = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface Seal {
  readonly seal: (row: KeychainRow, text: string) => string;
  /** The text, or undefined when another key sealed it, or it was sealed for another row. */
  readonly open: (row: KeychainRow, sealed: string) => string | undefined;
}

/** What the text is sealed to, so a row copied over another person's opens as nothing. */
const boundTo = ({ server, owner, kind }: KeychainRow): Buffer =>
  Buffer.from(JSON.stringify([server, owner, kind]));

/**
 * Seals with a key made from Dipper's sign-in secret. Without one there is no sign-in and the keychain
 * is in memory, so a key made up now lasts as long as what it seals.
 */
export function sealWith(secret: string | undefined): Seal {
  const key = createHmac("sha256", secret ?? randomBytes(32))
    .update(KEY_DOMAIN)
    .digest();
  return {
    seal: (row, text) => {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(CIPHER, key, iv).setAAD(boundTo(row));
      const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
    },
    open: (row, sealed) => {
      const bytes = Buffer.from(sealed, "base64url");
      if (bytes.length < IV_BYTES + TAG_BYTES) {
        return undefined;
      }
      const iv = bytes.subarray(0, IV_BYTES);
      const tag = bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
      const decipher = createDecipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES })
        .setAAD(boundTo(row))
        .setAuthTag(tag);
      const body = decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES));
      try {
        return Buffer.concat([body, decipher.final()]).toString("utf8");
      } catch (error) {
        // final() fails when the tag doesn't match, as after the sign-in secret changes. The person
        // then signs in again.
        if (error instanceof Error) {
          return undefined;
        }
        throw error;
      }
    },
  };
}
