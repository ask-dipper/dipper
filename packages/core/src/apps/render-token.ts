// Short-lived, read-only tokens that let Dipper's own headless browser load a page as a person on
// a hosted server without the local picker (concept/apps.md#headless-rendering). Signed with a key
// derived from DIPPER_AUTH_SECRET so both the web server and the CLI can mint them without shared
// state.
import { createHmac, timingSafeEqual } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** Cookie carrying a render token from Chromium to Dipper's web server. */
export const RENDER_COOKIE = "dipper_render";

/** Covers page open (30s), Cube's draw timeout (150s), and PDF/screenshot capture. */
export const RENDER_TOKEN_LIFETIME_S = 240;

const KEY_DOMAIN = "dipper:render-token:v1";

const AppScope = Type.Object(
  { kind: Type.Literal("app"), app: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);

const AnswerScope = Type.Object(
  {
    kind: Type.Literal("answer"),
    conversation: Type.String({ minLength: 1 }),
    callId: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

const RenderScopeSchema = Type.Union([AppScope, AnswerScope]);

/** What a render token was minted to draw: one app page, or one conversation's answer page. */
export type RenderScope = Static<typeof RenderScopeSchema>;

/** Who a render token draws as, and what it was minted to draw. */
export interface RenderClaims {
  readonly email: string;
  readonly scope: RenderScope;
}

const Payload = Type.Object(
  {
    email: Type.String({ minLength: 1 }),
    scope: RenderScopeSchema,
    iat: Type.Integer(),
    exp: Type.Integer(),
  },
  { additionalProperties: false },
);

function signingKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(KEY_DOMAIN).digest();
}

function digestOf(key: Buffer, body: string): Buffer {
  return createHmac("sha256", key).update(body).digest();
}

/** Mints a short-lived signed render token for the person and render target. */
export function signRenderToken(
  secret: string,
  claims: RenderClaims,
  now: () => Date = () => new Date(),
): string {
  const iat = Math.floor(now().getTime() / 1000);
  const body = Buffer.from(
    JSON.stringify({
      email: claims.email,
      scope: claims.scope,
      iat,
      exp: iat + RENDER_TOKEN_LIFETIME_S,
    }),
  ).toString("base64url");
  const signature = digestOf(signingKey(secret), body).toString("base64url");
  return `${body}.${signature}`;
}

function splitToken(token: string): readonly [string, string] | undefined {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1 || token.includes(".", dot + 1)) {
    return undefined;
  }
  return [token.slice(0, dot), token.slice(dot + 1)];
}

function signatureMatches(secret: string, body: string, encoded: string): boolean {
  const expected = digestOf(signingKey(secret), body);
  const actual = Buffer.from(encoded, "base64url");
  return (
    actual.length === expected.length &&
    actual.toString("base64url") === encoded &&
    timingSafeEqual(expected, actual)
  );
}

function decodePayload(body: string): Static<typeof Payload> | undefined {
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

/** Verifies a render token's signature, shape, and expiry. Returns undefined when invalid. */
export function verifyRenderToken(
  secret: string,
  token: string,
  now: () => Date = () => new Date(),
): RenderClaims | undefined {
  const parts = splitToken(token);
  if (parts === undefined || !signatureMatches(secret, parts[0], parts[1])) {
    return undefined;
  }
  const payload = decodePayload(parts[0]);
  const nowSec = Math.floor(now().getTime() / 1000);
  if (payload === undefined || nowSec >= payload.exp || payload.iat > nowSec + 5) {
    return undefined;
  }
  return { email: payload.email, scope: payload.scope };
}
