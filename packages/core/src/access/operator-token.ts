// What the CLI on the stack's own machine sends the stack's web server to run a command as a
// person it names with --as (concept/commands.md). Whoever holds DIPPER_AUTH_SECRET can already
// act as anyone, so the token proves only that, for one minute. Its key is derived for this purpose
// alone, so no other signed token can stand in for it, nor it for another.
import { createHmac, timingSafeEqual } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

const LIFETIME_S = 60;

/** How far this machine's clock may step back between signing and checking. */
const CLOCK_STEP_S = 5;

const KEY_DOMAIN = "dipper:operator-token:v1";

const Payload = Type.Object(
  {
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

const seconds = (at: Date): number => Math.floor(at.getTime() / 1000);

/** Signs a token that lets the CLI act as this email for a minute. */
export function signOperatorToken(secret: string, email: string, now: Date): string {
  const iat = seconds(now);
  const payload: Static<typeof Payload> = { email, iat, exp: iat + LIFETIME_S };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${digestOf(secret, body).toString("base64url")}`;
}

function payloadOf(body: string): Static<typeof Payload> | undefined {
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

/** Whether the signature is this body's own, in its one spelling. */
function isSigned(secret: string, body: string, signature: string): boolean {
  const expected = digestOf(secret, body);
  const actual = Buffer.from(signature, "base64url");
  return (
    actual.length === expected.length &&
    actual.toString("base64url") === signature &&
    timingSafeEqual(expected, actual)
  );
}

const isCurrent = ({ iat, exp }: Static<typeof Payload>, at: number): boolean =>
  at < exp && iat <= at + CLOCK_STEP_S && exp - iat === LIFETIME_S;

/** The email the token names, or undefined when it is forged, malformed, or out of date. */
export function verifyOperatorToken(secret: string, token: string, now: Date): string | undefined {
  const [body = "", signature = "", ...rest] = token.split(".");
  if (rest.length > 0 || !isSigned(secret, body, signature)) {
    return undefined;
  }
  const payload = payloadOf(body);
  return payload !== undefined && isCurrent(payload, seconds(now)) ? payload.email : undefined;
}
