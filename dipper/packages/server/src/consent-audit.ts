// Records the answer on the page where a person allows an app (concept/measurement.md#access-grants).
// It runs after the OAuth provider's own hook, which has then checked the signed request, and before
// the provider saves the approval.
import { getOAuthProviderState } from "@better-auth/oauth-provider";
import { knownScopes } from "@dipper/core";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import Type from "typebox";
import { Value } from "typebox/value";
import { consentOf } from "./app-grants.ts";
import type { GrantAudit } from "./grant-audit.ts";

type IsListed = (email: string) => Promise<boolean>;

const Answer = Type.Object({
  accept: Type.Boolean(),
  oauth_query: Type.String({ minLength: 1 }),
  scope: Type.Optional(Type.String()),
});

/** Someone access.yaml no longer lists can't allow an app with a browser that is still open. */
async function checkListed(email: string, isListed: IsListed): Promise<void> {
  if (!(await isListed(email))) {
    throw new APIError("FORBIDDEN", {
      error: "access_denied",
      message: "This email can't sign in to this Dipper.",
    });
  }
}

const recordAnswer = (audit: GrantAudit, isListed: IsListed) =>
  createAuthMiddleware(async (ctx) => {
    const session = await getSessionFromCtx(ctx);
    if (session === null) {
      throw new APIError("UNAUTHORIZED", { error: "unauthorized", message: "Sign in first." });
    }
    await checkListed(session.user.email, isListed);
    const body: unknown = ctx.body;
    const request = (await getOAuthProviderState())?.query;
    // The signature is unique to one request, and is kept only inside the operation's hash.
    const signature = Value.Check(Answer, body)
      ? new URLSearchParams(body.oauth_query).get("sig")
      : null;
    if (!Value.Check(Answer, body) || request === undefined || signature === null) {
      throw new APIError("BAD_REQUEST", {
        error: "invalid_request",
        message: "This request can't be answered. Start again from the app.",
      });
    }
    const scope = body.scope ?? new URLSearchParams(request).get("scope") ?? "";
    await audit.decide({
      command: body.accept ? "connected_app.approve" : "connected_app.deny",
      allows: body.accept,
      person: session.user.email,
      surface: "web",
      key: `consent:${signature}`,
      details: { grant: "app", scopes: knownScopes(scope.split(" ")) },
    });
  });

/** Finishes an approval only from the row the provider saved, not from how it replied. */
const settleAnswer = (audit: GrantAudit) =>
  createAuthMiddleware(async (ctx) => {
    if (isAPIError(ctx.context.returned)) {
      return;
    }
    const body: unknown = ctx.body;
    if (Value.Check(Answer, body) && !body.accept) {
      await audit.settle("succeeded");
      return;
    }
    const session = await getSessionFromCtx(ctx);
    const clientId = new URLSearchParams((await getOAuthProviderState())?.query).get("client_id");
    if (session === null || clientId === null) {
      return;
    }
    const consent = await consentOf(ctx.context, session.user.id, clientId);
    // An app may ask that the person signs in again first. The provider then saves nothing yet.
    await (consent !== undefined && consent.updatedAt >= audit.decidedAt()
      ? audit.settle("succeeded", {
          grant: "app",
          id: consent.id,
          scopes: knownScopes(consent.scopes),
        })
      : audit.settle("aborted"));
  });

/** List it after the OAuth provider, whose hook checks the request first. */
export function consentAudit(audit: GrantAudit, isListed: IsListed): BetterAuthPlugin {
  const answers = ({ path }: { path?: string | undefined }) => path === "/oauth2/consent";
  return {
    id: "dipper-consent-audit",
    hooks: {
      before: [{ matcher: answers, handler: recordAnswer(audit, isListed) }],
      after: [{ matcher: answers, handler: settleAnswer(audit) }],
    },
  };
}
