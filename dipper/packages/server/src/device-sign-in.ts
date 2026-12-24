// `dipper login` (concept/hosting.md#signing-in-from-the-cli): Better Auth's device authorization
// (RFC 8628). The CLI asks for a code, the person allows it in a browser where they are signed in,
// at /connect/device, and the CLI then gets a session of its own, marked with what it may do.
//
// The CLI sends its session as `Authorization: Bearer`, which only Dipper reads, through
// cliSignInReader. Better Auth's bearer plugin would also let it in to every /api/auth route, where
// a sign-in that only reads could allow a second one that writes, or an app. So that plugin stays
// out, and to Better Auth a CLI is signed in nowhere.
import type { IncomingHttpHeaders } from "node:http";
import { DEVICE_CLIENT, readDeviceScope } from "@dipper/core";
import type { AuthContext, BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { deviceAuthorization } from "better-auth/plugins/device-authorization";
import Type from "typebox";
import { Value } from "typebox/value";

const APPROVE_PAGE = "/connect/device";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A CLI stays signed in this long after its last use, as a browser does. */
const SESSION_MS = 7 * DAY_MS;

/** What the CLI signed in for, which the server keeps with the session. Unset on a browser's. */
export const CLI_SESSION_FIELDS = {
  cliScope: { type: "string", required: false, input: false },
  cliMachine: { type: "string", required: false, input: false },
} as const;

/** Who a CLI's sign-in belongs to, and what it may do. */
export interface CliSignIn {
  readonly email: string;
  readonly scope: "read" | "write";
}

const refused = (error: string, description: string) =>
  new APIError("BAD_REQUEST", { error, error_description: description });

const NewCode = Type.Object({ user_id: Type.Optional(Type.String()) });
const Granted = Type.Object({ access_token: Type.String(), scope: Type.String() });

type IsListed = (email: string) => Promise<boolean>;

/** Only the person who allows a request may be named on it, and only then. */
const askForCode = createAuthMiddleware(async (ctx) => {
  const body: unknown = ctx.body;
  if (Value.Check(NewCode, body) && body.user_id !== undefined) {
    return Promise.reject(refused("invalid_request", "Dipper takes no user_id."));
  }
  // A request nobody answered is never polled again, so nothing else would clear it.
  await ctx.context.adapter.deleteMany({
    model: "deviceCode",
    where: [{ field: "expiresAt", operator: "lt", value: new Date() }],
  });
});

/** Someone access.yaml no longer lists can't allow a sign-in with a browser that is still open. */
const answerCode = (isListed: IsListed) =>
  createAuthMiddleware(async (ctx) => {
    const session = await getSessionFromCtx(ctx);
    if (session !== null && !(await isListed(session.user.email))) {
      throw new APIError("FORBIDDEN", {
        error: "access_denied",
        error_description: "This email can't sign in to this Dipper.",
      });
    }
  });

/**
 * Marks the session a CLI just got with what was allowed. Until then it works nowhere, so a
 * failure here leaves a session nobody can use, never one that may do more than was allowed.
 */
const giveSession = (isListed: IsListed) =>
  createAuthMiddleware(async (ctx) => {
    const made = ctx.context.newSession;
    const reply: unknown = ctx.context.returned;
    if (!made || !Value.Check(Granted, reply)) {
      return;
    }
    const { token } = made.session;
    const asked = readDeviceScope(reply.scope);
    if (asked === undefined || !(await isListed(made.user.email))) {
      await ctx.context.internalAdapter.deleteSession(token);
      throw refused("access_denied", "This email can't sign in to this Dipper.");
    }
    await ctx.context.internalAdapter.updateSession(token, {
      cliScope: asked.scope,
      cliMachine: asked.machine ?? null,
    });
  });

/** `dipper logout`. Better Auth then answers as it does a browser that was already signed out. */
const signOutCli = createAuthMiddleware(async (ctx) => {
  const token = sessionTokenIn(ctx.headers?.get("authorization") ?? undefined);
  if (token !== undefined && (await cliSessionOf(ctx.context, token)) !== undefined) {
    await ctx.context.internalAdapter.deleteSession(token);
  }
});

/** Better Auth's device authorization, and Dipper's rules around it. */
export function devicePlugins(
  isListed: IsListed,
): [ReturnType<typeof deviceAuthorization>, BetterAuthPlugin] {
  const answers = new Set(["/device", "/device/approve", "/device/deny"]);
  const rules = {
    id: "dipper-device-sign-in",
    hooks: {
      before: [
        { matcher: ({ path }) => path === "/device/code", handler: askForCode },
        { matcher: ({ path }) => answers.has(path ?? ""), handler: answerCode(isListed) },
        { matcher: ({ path }) => path === "/sign-out", handler: signOutCli },
      ],
      after: [{ matcher: ({ path }) => path === "/device/token", handler: giveSession(isListed) }],
    },
  } satisfies BetterAuthPlugin;
  return [
    deviceAuthorization({
      verificationUri: APPROVE_PAGE,
      expiresIn: "10m",
      interval: "5s",
      validateClient: (client) => client === DEVICE_CLIENT,
      onDeviceAuthRequest: (_client, scope) => {
        if (readDeviceScope(scope) === undefined) {
          throw refused("invalid_scope", "Ask for read or write, and name the computer.");
        }
      },
    }),
    rules,
  ];
}

const Kept = Type.Object({
  user: Type.Object({ email: Type.String() }),
  session: Type.Object({
    id: Type.String(),
    cliScope: Type.Union([Type.Literal("read"), Type.Literal("write")]),
    expiresAt: Type.Refine(Type.Unsafe<Date>({}), (value) => value instanceof Date),
  }),
});

/** A session's token in an Authorization header, by the form Better Auth gives them. */
function sessionTokenIn(authorization: IncomingHttpHeaders["authorization"]): string | undefined {
  return /^Bearer ([A-Za-z0-9]{32})$/i.exec(authorization ?? "")?.[1];
}

/** The unexpired session with this token, if a CLI signed in with it. Never a browser's. */
async function cliSessionOf(
  { internalAdapter }: Pick<AuthContext, "internalAdapter">,
  token: string,
) {
  const found: unknown = await internalAdapter.findSession(token);
  return Value.Check(Kept, found) && found.session.expiresAt > new Date() ? found : undefined;
}

/**
 * Reads who a CLI's Authorization header signs in, and lets the sign-in last a week from today.
 * `listed` gives back the email of a person access.yaml lists, and ends everyone else's sign-ins.
 */
export function cliSignInReader<Options extends BetterAuthOptions>(
  auth: { readonly $context: Promise<AuthContext<Options>> },
  listed: (email: string | undefined) => Promise<string | undefined>,
): (authorization: string | undefined) => Promise<CliSignIn | undefined> {
  return async (authorization) => {
    const token = sessionTokenIn(authorization);
    if (token === undefined) {
      return undefined;
    }
    const context = await auth.$context;
    const found = await cliSessionOf(context, token);
    const email = await listed(found?.user.email);
    if (found === undefined || email === undefined) {
      return undefined;
    }
    const until = Date.now() + SESSION_MS;
    if (until - found.session.expiresAt.getTime() > DAY_MS) {
      await context.internalAdapter.updateSession(token, { expiresAt: new Date(until) });
    }
    return { email, scope: found.session.cliScope };
  };
}

/** Reads the ID of the sign-in in a CLI's Authorization header, which signs nobody in. */
export function cliSessionIdReader<Options extends BetterAuthOptions>(auth: {
  readonly $context: Promise<AuthContext<Options>>;
}): (authorization: string | undefined) => Promise<string | undefined> {
  return async (authorization) => {
    const token = sessionTokenIn(authorization);
    return token === undefined
      ? undefined
      : (await cliSessionOf(await auth.$context, token))?.session.id;
  };
}
