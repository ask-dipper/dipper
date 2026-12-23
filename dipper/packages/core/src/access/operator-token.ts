// The operator credential: how a CLI on the server's own machine calls the running web server as
// a person (concept/hosting.md#the-cli-and-the-web-server). Whoever can read DIPPER_AUTH_SECRET
// already runs the stack, so the token proves that and names the person. It lasts one minute, and
// its key, prefix and audience are its own, so no render token, access token, session or personal
// token can stand in for it, nor it for them. Its own module, `@dipper/core/operator-token`, so
// the CLI can sign one without loading the rest of core.
import Type from "typebox";
import { Value } from "typebox/value";
import { openBody, signBody } from "./signed-body.ts";

/** Long enough for a slow start of the request, and too short to be worth keeping. */
export const OPERATOR_TOKEN_LIFETIME_S = 60;

const PURPOSE = "dipper:operator-token:v1";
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
  return `${PREFIX}.${signBody({ secret, purpose: PURPOSE }, claims)}`;
}

/** The person an operator credential names, or undefined when it isn't valid now. */
export function verifyOperatorToken(
  secret: string,
  token: string,
  now: () => Date = () => new Date(),
): { readonly email: string } | undefined {
  const claims = token.startsWith(`${PREFIX}.`)
    ? openBody({ secret, purpose: PURPOSE }, token.slice(PREFIX.length + 1))
    : undefined;
  const seconds = Math.floor(now().getTime() / 1000);
  if (!Value.Check(Payload, claims) || seconds >= claims.exp || claims.iat > seconds + 5) {
    return undefined;
  }
  // A longer life than Dipper signs is no token of Dipper's.
  return claims.exp - claims.iat === OPERATOR_TOKEN_LIFETIME_S
    ? { email: claims.email }
    : undefined;
}
