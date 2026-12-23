// Short-lived, read-only tokens that let Dipper's own headless browser load a page as a person on
// a hosted server without the local picker (concept/apps.md#headless-rendering). Signed with a key
// derived from DIPPER_AUTH_SECRET so both the web server and the CLI can mint them without shared
// state.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { openBody, signBody } from "../access/signed-body.ts";

/** Cookie carrying a render token from Chromium to Dipper's web server. */
export const RENDER_COOKIE = "dipper_render";

/** Covers page open (30s), Cube's draw timeout (150s), and PDF/screenshot capture. */
export const RENDER_TOKEN_LIFETIME_S = 240;

const PURPOSE = "dipper:render-token:v1";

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

/** Mints a short-lived signed render token for the person and render target. */
export function signRenderToken(
  secret: string,
  claims: RenderClaims,
  now: () => Date = () => new Date(),
): string {
  const iat = Math.floor(now().getTime() / 1000);
  const { email, scope } = claims;
  return signBody(
    { secret, purpose: PURPOSE },
    { email, scope, iat, exp: iat + RENDER_TOKEN_LIFETIME_S },
  );
}

/** Verifies a render token's signature, shape, and expiry. Returns undefined when invalid. */
export function verifyRenderToken(
  secret: string,
  token: string,
  now: () => Date = () => new Date(),
): RenderClaims | undefined {
  const payload = openBody({ secret, purpose: PURPOSE }, token);
  const nowSec = Math.floor(now().getTime() / 1000);
  if (!Value.Check(Payload, payload) || nowSec >= payload.exp || payload.iat > nowSec + 5) {
    return undefined;
  }
  return { email: payload.email, scope: payload.scope };
}
