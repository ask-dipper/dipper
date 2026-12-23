// The operator credential: how a CLI on the server's own machine calls the running web server as
// a person (concept/hosting.md#the-cli-and-the-web-server). Whoever can read DIPPER_AUTH_SECRET
// already runs the stack, so the token proves that and names the person. It lasts one minute, and
// its key, prefix and audience are its own, so no render token, access token, session or personal
// token can stand in for it, nor it for them. Its own module, `@dipper/core/operator-token`, so
// the CLI can sign one without loading the rest of core.
import { createHmac, timingSafeEqual } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** Long enough for a slow start of the request, and too short to be worth keeping. */
export const OPERATOR_TOKEN_LIFETIME_S = 60;

const KEY_DOMAIN = "dipper:operator-token:v1";
const PREFIX = "dipperop";
const AUDIENCE = "dipper:web-server";

const Payload = Type.Object(
  {
    aud: Type.Literal(AUDIENCE),
    email: Type.String({ minLength: 1 }),
    iat: Type.Integer(),
    exp: Type.Integer(),
  },
  { additionalProperties: false },
);

function digestOf(secret: string, body: string): Buffer {
  const key = createHmac("sha256", secret).update(KEY_DOMAIN).digest();
  return createHmac("sha256", key).update(body).digest();
}

/**
 * Signs a one-minute credential to call the web server as this person, sent as
 * `Authorization: Bearer <token>`.
 */
export function signOperatorToken(
  secret: string,
  email: string,
  now: () => Date = () => new Date(),
): string {
  const iat = Math.floor(now().getTime() / 1000);
  const claims = { aud: AUDIENCE, email, iat, exp: iat + OPERATOR_TOKEN_LIFETIME_S };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${PREFIX}.${body}.${digestOf(secret, body).toString("base64url")}`;
}

function signedBody(secret: string, token: string): string | undefined {
  const [prefix, body, signature, ...rest] = token.split(".");
  if (prefix !== PREFIX || body === undefined || signature === undefined || rest.length > 0) {
    return undefined;
  }
  const expected = digestOf(secret, body);
  const actual = Buffer.from(signature, "base64url");
  // Two spellings of one signature decode alike, so compare the spelling too.
  const same =
    actual.length === expected.length &&
    actual.toString("base64url") === signature &&
    timingSafeEqual(expected, actual);
  return same ? body : undefined;
}

function claimsOf(body: string): Static<typeof Payload> | undefined {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return Value.Check(Payload, parsed) ? parsed : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/** The person an operator credential names, or undefined when it isn't valid now. */
export function verifyOperatorToken(
  secret: string,
  token: string,
  now: () => Date = () => new Date(),
): { readonly email: string } | undefined {
  const body = signedBody(secret, token);
  const claims = body === undefined ? undefined : claimsOf(body);
  const seconds = Math.floor(now().getTime() / 1000);
  if (claims === undefined || seconds >= claims.exp || claims.iat > seconds + 5) {
    return undefined;
  }
  // A longer life than Dipper signs is no token of Dipper's.
  return claims.exp - claims.iat === OPERATOR_TOKEN_LIFETIME_S
    ? { email: claims.email }
    : undefined;
}
