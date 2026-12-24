// The signed text inside Dipper's own short-lived tokens: claims, and a signature under a key
// derived from the stack's sign-in secret for one purpose alone, so a token made for one purpose
// never passes for another. What the claims mean, and when they end, is each token's own.
import { createHmac, timingSafeEqual } from "node:crypto";

export interface SigningKey {
  /** DIPPER_AUTH_SECRET. */
  readonly secret: string;
  /** What the token is for, such as "dipper:render-token:v1". */
  readonly purpose: string;
}

function digestOf({ secret, purpose }: SigningKey, body: string): Buffer {
  const key = createHmac("sha256", secret).update(purpose).digest();
  return createHmac("sha256", key).update(body).digest();
}

/** The claims and their signature, as `<claims>.<signature>`. */
export function signBody(key: SigningKey, claims: object): string {
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${digestOf(key, body).toString("base64url")}`;
}

function matches(key: SigningKey, body: string, signature: string): boolean {
  const expected = digestOf(key, body);
  const actual = Buffer.from(signature, "base64url");
  // Two spellings of one signature decode alike, so compare the spelling too.
  return (
    actual.length === expected.length &&
    actual.toString("base64url") === signature &&
    timingSafeEqual(expected, actual)
  );
}

/** The claims signBody signed with this key, for the caller to check, or undefined. */
export function openBody(key: SigningKey, signed: string): unknown {
  const [body, signature, ...rest] = signed.split(".");
  if (body === undefined || signature === undefined || rest.length > 0) {
    return undefined;
  }
  if (!matches(key, body, signature)) {
    return undefined;
  }
  try {
    const claims: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return claims;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}
