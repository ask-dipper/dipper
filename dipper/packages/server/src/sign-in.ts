// Sign-in for the web app through Better Auth (concept/hosting.md): with Google, or a link sent by
// email, for the people access.yaml lists. The same sign-in lets MCP clients act as a person (oauth.ts), and keeps personal API tokens
// (api-tokens.ts). Sessions and tokens live in Postgres on a stack, and the tables are created
// when the server starts.
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import {
  pagesUrlOf,
  accessLists,
  postmarkMail,
  type Mail,
  type AccountStore,
  type AuditStore,
  type AuthConfig,
  type Config,
  type Invites,
  type SignInServices,
  type TokenStore,
} from "@dipper/core";
import type { McpPerson } from "@dipper/mcp-server";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { magicLink } from "better-auth/plugins/magic-link";
import { Pool } from "pg";
import { Value } from "typebox/value";
import { accountStore } from "./accounts.ts";
import {
  cliSessionIdReader,
  cliSignInReader,
  CLI_SESSION_FIELDS,
  devicePlugins,
  type CliSignIn,
} from "./device-sign-in.ts";
import { API_TOKEN_ROUTES, apiTokenPlugin, apiTokenReader, tokenStore } from "./api-tokens.ts";
import { currentAccount, forgetWithdrawnGrant } from "./app-grants.ts";
import { consentAudit } from "./consent-audit.ts";
import { postmark } from "./email.ts";
import { GoogleIdentity, profileFromGoogle, unlinkRenamed } from "./google-accounts.ts";
import { grantAudit, type GrantAudit } from "./grant-audit.ts";
import { invitesFor } from "./invites.ts";
import {
  authAddress,
  AUTH_IP_HEADER,
  linkCap,
  LINKS_PER_HOUR,
  proxyHeaderOf,
  RATE_LIMIT,
} from "./limits.ts";
import { mcpChallenge, oauthPlugins, tokenReader, type OAuthOptions } from "./oauth.ts";
import { log, reportError } from "./telemetry/log.ts";

type Method = "google" | "email";

export interface SignInOptions {
  /** Signs sessions. At least 32 characters. */
  readonly secret: string;
  /** The web app's address, which emailed links and Google's callback point to. */
  readonly baseUrl: string;
  /** The header a loopback proxy overwrites with a visitor's address, where one serves the public URL. */
  readonly proxyHeader?: string | undefined;
  /** Postgres on a stack. Tests pass an in-memory SQLite database. */
  readonly database: Pool | DatabaseSync;
  readonly google?: { readonly clientId: string; readonly clientSecret: string } | undefined;
  /** Sends a sign-in link. Without it, nobody signs in by email. */
  readonly sendLink?: (email: string, link: string) => Promise<void>;
  /** Sends any email. Without it, nobody is sent an invite. */
  readonly sendMail?: ((mail: Mail) => Promise<void>) | undefined;
  /** Whether access.yaml lets this email sign in. */
  readonly isListed: (email: string) => Promise<boolean>;
  /** Forgets what else Dipper keeps for someone no longer listed, such as their MCP sign-ins. */
  readonly forgetPerson?: ((email: string) => Promise<void>) | undefined;
  /** Where approvals are recorded first. Without it, nobody can allow an app or a CLI. */
  readonly audit?: AuditStore | undefined;
  /** Fetches an MCP client's client file. Tests pass one that answers without the network. */
  readonly fetchClientFile?: OAuthOptions["fetchClientFile"] | undefined;
}

export interface SignIn extends SignInServices {
  /** The ways to sign in, for the sign-in page. */
  readonly methods: readonly Method[];
  /** Better Auth's routes, which the web server mounts under /api/auth. */
  readonly handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  /**
   * The signed-in person's email, from the session cookie in these headers. Once a day this renews
   * the sign-in, and gives `renew` the cookies that keep the browser signed in as long.
   */
  readonly emailOf: (
    headers: IncomingHttpHeaders,
    renew?: (cookies: readonly string[]) => void,
  ) => Promise<string | undefined>;
  /** The ID of the sign-in these headers carry, a browser's or a CLI's, never its token. */
  readonly sessionIdOf: (headers: IncomingHttpHeaders) => Promise<string | undefined>;
  /** Whoever `dipper login` signed in, from this Authorization header, and what they may do. */
  readonly cliPersonOf: (authorization: string | undefined) => Promise<CliSignIn | undefined>;
  /**
   * Whoever an MCP client acts as, from the app's access token, a CLI's sign-in or a personal API
   * token in this Authorization header, and whether they may change anything: only a sign-in or an
   * app granted `write` may, since a personal token only reads.
   */
  readonly mcpPersonOf: (authorization: string | undefined) => Promise<McpPerson | undefined>;
  /** The email of a personal API token's owner, from this Authorization header. */
  readonly tokenEmailOf: (authorization: string | undefined) => Promise<string | undefined>;
  /** Personal API tokens, for the token commands. */
  readonly tokens: TokenStore;
  /** Names, connected apps, and sign-ins, for the account commands. */
  readonly accounts: AccountStore;
  /** Who has signed in, and invite emails where this Dipper sends email. */
  readonly invites: Invites;
  /** What /mcp answers an app that sends no valid token, so the app starts sign-in. */
  readonly mcpChallenge: string;
}

/** Sign-in from the config, with sessions in its Postgres and links sent through Postmark. */
export async function signInFor(
  config: Config,
  auth: AuthConfig,
  { forgetPerson, audit }: Pick<SignInOptions, "forgetPerson" | "audit"> = {},
): Promise<SignIn & { readonly close: () => Promise<void> }> {
  // Sign-in names it in links, in Google's callback, and as the audience of every token it gives an
  // app for /mcp.
  const baseUrl = pagesUrlOf(config);
  if (baseUrl === undefined) {
    throw new Error("Set DIPPER_WEB_URL, which sign-in links and Google's callback point to.");
  }
  if (config.databaseUrl === undefined) {
    throw new Error("Set DIPPER_AUTH_DATABASE_URL, where sign-ins are kept.");
  }
  const database = sessionPool(config.databaseUrl);
  try {
    const signIn = await startSignIn({
      secret: auth.secret,
      baseUrl,
      proxyHeader: proxyHeaderOf(config),
      database,
      google: auth.google,
      ...(auth.email === undefined
        ? {}
        : {
            sendLink: postmark(auth.email.postmarkToken, auth.email.from),
            sendMail: postmarkMail(auth.email.postmarkToken, auth.email.from),
          }),
      isListed: listedIn(config.repoDir),
      forgetPerson,
      audit,
    });
    return { ...signIn, close: async () => database.end() };
  } catch (error) {
    await database.end().catch((closeError: unknown) => {
      reportError("sign_in_pool_close_failed", closeError);
    });
    throw error;
  }
}

/**
 * The Postgres pool for sign-ins. pg reports a dropped idle connection, such as when Postgres
 * restarts, as an error on the pool, and with no listener Node would stop the web server. It is
 * reported by its class (reportError).
 */
function sessionPool(databaseUrl: string): Pool {
  const pool = new Pool({ connectionString: databaseUrl });
  pool.on("error", (error) => {
    reportError("sign_in_connection_dropped", error);
  });
  return pool;
}

/** Whether access.yaml in the client repo lists the email, in any case. */
export function listedIn(repoDir: string): (email: string) => Promise<boolean> {
  return async (email) => accessLists(repoDir, email);
}

type ValidateUserInfo = NonNullable<NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]>;

interface Refusal {
  error: string;
  errorDescription: string;
}

/** Better Auth's check. It passes the account's own ID, once the person has an account. */
type CheckPerson = (...info: Parameters<ValidateUserInfo>) => Promise<Refusal | undefined>;

/**
 * Checked when someone signs in for the first time, and each time with Google: only people
 * access.yaml lists, and from Google only an address Google has verified,
 * since a new account takes the access of whoever access.yaml lists under its email.
 */
function checkPerson(isListed: (email: string) => Promise<boolean>): CheckPerson {
  return async ({ user, source }, { context }) => {
    if (source.method === "oauth" && user.emailVerified !== true) {
      return { error: "unverified", errorDescription: "Google hasn't verified this email." };
    }
    if (!(await isListed(user.email ?? ""))) {
      return { error: "not_listed", errorDescription: "This email can't sign in to this Dipper." };
    }
    if (source.method !== "oauth") {
      return undefined;
    }
    // A renamed account was unlinked before Better Auth looked for it (mapProfileToUser below). If
    // it still found the old address's account, refuse: that one may be someone else's now.
    if (await unlinkRenamed(context, Value.Parse(GoogleIdentity, source.oauth?.profile))) {
      return {
        error: "address_changed",
        errorDescription: "Your Google address has changed. Sign in with Google again.",
      };
    }
    if (source.action === "link-account" && user.id !== undefined) {
      await profileFromGoogle(context, user.id, user);
    }
    return undefined;
  };
}

/**
 * Sends a link only to someone access.yaml lists, in the background, and at most LINKS_PER_HOUR to
 * one email. Anyone else gets the same answer, just as fast, so the page doesn't tell a stranger
 * who can sign in. A failure to send goes to the server's log by its class, never the email or the
 * link, since the page has already answered.
 */
function sendToListed(
  sendLink: (email: string, link: string) => Promise<void>,
  isListed: (email: string) => Promise<boolean>,
): Parameters<typeof magicLink>[0]["sendMagicLink"] {
  const sendCapped = linkCap(LINKS_PER_HOUR, 60 * 60 * 1000);
  return async ({ email, url }) => {
    if (await isListed(email)) {
      void sendCapped(email, async () => sendLink(email, url)).catch((error: unknown) => {
        reportError("sign_in_link_failed", error);
      });
    }
  };
}

/** Who has signed in, and invite emails where this Dipper sends email. An account exists once its owner signs in. */
function invitesOf(
  { baseUrl, sendMail }: SignInOptions,
  hasAccount: (email: string) => Promise<boolean>,
): Invites {
  return invitesFor({ baseUrl, sendMail, hasAccount });
}

/**
 * Better Auth's own routes for a person's name, sign-ins, and connected apps. The commands do each
 * (accounts.ts), so every change goes through one door, and no page can read a session's token.
 */
const ACCOUNT_ROUTES = [
  "/update-user",
  "/update-session",
  "/list-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/oauth2/get-consent",
  "/oauth2/get-consents",
  "/oauth2/update-consent",
  "/oauth2/delete-consent",
];

// Provider diagnostics can quote the entire callback URL, including private parameters.
const authLogger: BetterAuthOptions["logger"] = {
  log(level) {
    if (level === "warn" || level === "error") {
      log(level, "sign_in_diagnostic");
    }
  },
};

/** The ways to sign in that are set up. */
function waysOf({ google, sendLink }: SignInOptions): Method[] {
  return [
    ...(google === undefined ? [] : ["google" as const]),
    ...(sendLink === undefined ? [] : ["email" as const]),
  ];
}

/** Give Better Auth only Dipper's checked client address, not a caller-supplied header. */
function withAuthAddress(
  handler: SignIn["handler"],
  proxyHeader: string | undefined,
): SignIn["handler"] {
  return async (request, response) => {
    request.headers[AUTH_IP_HEADER] = authAddress(
      request.socket.remoteAddress,
      proxyHeader === undefined ? undefined : request.headers[proxyHeader],
    );
    return handler(request, response);
  };
}

/**
 * A command that changes membership revokes the person's sign-ins immediately. For a hand
 * edit, do the same when first refusing an unlisted identity, across all of their browsers.
 */
function listedIdentity(
  { isListed, forgetPerson }: Pick<SignInOptions, "isListed" | "forgetPerson">,
  tokens: TokenStore,
) {
  return async (email: string | undefined) => {
    if (email === undefined || (await isListed(email))) {
      return email;
    }
    await tokens.revokeAll(email);
    await forgetPerson?.(email.toLowerCase());
    return undefined;
  };
}

// Google proves identity. Dipper never calls a Google API on the person's behalf. Better Auth
// merges the returned fields into the account, so omitting them would still save the tokens.
const identityOnly = {
  before: async () =>
    Promise.resolve({
      data: {
        accessToken: null,
        refreshToken: null,
        idToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
      },
    }),
};

/** Clear tokens saved by earlier releases without touching sessions, API keys or MCP grants. */
async function forgetGoogleTokens(database: SignInOptions["database"]): Promise<void> {
  const sql = `UPDATE "account"
    SET "accessToken" = NULL, "refreshToken" = NULL, "idToken" = NULL,
        "accessTokenExpiresAt" = NULL, "refreshTokenExpiresAt" = NULL
    WHERE "providerId" = 'google'
      AND ("accessToken" IS NOT NULL OR "refreshToken" IS NOT NULL OR "idToken" IS NOT NULL)`;
  if ("exec" in database) {
    database.exec(sql);
  } else {
    await database.query(sql);
  }
}

function authSettings(
  options: SignInOptions,
  grants: GrantAudit,
  forgetOldAddress: (profile: unknown) => Promise<void>,
) {
  const { baseUrl, google, sendLink, isListed, fetchClientFile } = options;
  return {
    secret: options.secret,
    baseURL: baseUrl,
    basePath: "/api/auth",
    database: options.database,
    telemetry: { enabled: false },
    // Hash at the adapter so links issued just before an upgrade still work until they expire.
    verification: { storeIdentifier: "hashed" },
    databaseHooks: { account: { create: identityOnly, update: identityOnly } },
    hooks: { after: forgetWithdrawnGrant(grants) },
    // Where a sign-in returns to must be a path on this site. Better Auth checks that, but skips
    // the check under a test runner unless told not to, and the tests should see what runs.
    advanced: { disableOriginCheck: false, ipAddress: { ipAddressHeaders: [AUTH_IP_HEADER] } },
    socialProviders:
      google === undefined
        ? {}
        : {
            google: {
              ...google,
              prompt: "select_account" as const,
              // Better Auth calls this once it has Google's answer and before it looks for the
              // account, so a renamed account signs in as its new address on the first try.
              mapProfileToUser: async (profile: unknown) => {
                await forgetOldAddress(profile);
                return {};
              },
            },
          },
    plugins: [
      ...oauthPlugins({ baseUrl, fetchClientFile }),
      consentAudit(grants, isListed),
      ...(sendLink === undefined
        ? []
        : [magicLink({ sendMagicLink: sendToListed(sendLink, isListed) })]),
      apiTokenPlugin(),
      ...devicePlugins(isListed, grants),
    ],
    // The JWT plugin's own route would hand out session JWTs, which /mcp has no use for.
    disabledPaths: ["/token", ...API_TOKEN_ROUTES, ...ACCOUNT_ROUTES],
    session: { additionalFields: CLI_SESSION_FIELDS },
    user: {
      validateUserInfo: checkPerson(isListed),
      additionalFields: {
        accessVersion: { type: "string", required: false, input: false, returned: false },
      },
    },
    rateLimit: RATE_LIMIT,
    logger: authLogger,
  } satisfies BetterAuthOptions;
}

/** A browser's session, and the headers of the reply Better Auth would have sent with it. */
interface BrowserSession {
  readonly headers: Headers;
  readonly response: { readonly user: { readonly email: string } } | null;
}

/** Reads who a browser's cookie signs in, and hands over the cookies that renew it. */
function browserReader(
  sessionOf: (headers: IncomingHttpHeaders) => Promise<BrowserSession>,
  listed: (email: string | undefined) => Promise<string | undefined>,
): SignIn["emailOf"] {
  return async (headers, renew) => {
    const session = await sessionOf(headers);
    const email = await listed(session.response?.user.email);
    const cookies = session.headers.getSetCookie();
    // For a session that is over, Better Auth clears the cookie. A newer sign-in may have set it.
    if (email !== undefined && cookies.length > 0) {
      renew?.(cookies);
    }
    return email;
  };
}

/** Creates the sign-in tables the database lacks, and starts Better Auth. */
export async function startSignIn(options: SignInOptions): Promise<SignIn> {
  const { baseUrl, isListed } = options;
  const grants = grantAudit(options.audit);
  const authOptions = authSettings(options, grants, async (profile): Promise<void> => {
    if (Value.Check(GoogleIdentity, profile)) {
      await unlinkRenamed(await auth.$context, profile);
    }
  });
  // Before Better Auth starts, since it checks the tables as it starts.
  const { runMigrations } = await getMigrations(authOptions);
  await runMigrations();
  await forgetGoogleTokens(options.database);
  const auth = betterAuth(authOptions);
  const readToken = tokenReader(
    baseUrl,
    async () => auth.api.getJwks(),
    async (claims) => currentAccount(await auth.$context, claims),
  );
  const tokens = tokenStore(auth, isListed);
  const listed = listedIdentity(options, tokens);
  const apiToken = apiTokenReader(auth);
  const readApiToken = async (authorization: string | undefined) =>
    listed(await apiToken(authorization));
  const cliPersonOf = cliSignInReader(auth, listed);
  const cliSessionIdOf = cliSessionIdReader(auth);
  const sessionOf = async (headers: IncomingHttpHeaders) =>
    auth.api.getSession({ headers: fromNodeHeaders(headers), returnHeaders: true });
  return {
    methods: waysOf(options),
    handler: withAuthAddress(
      toNodeHandler(async (request) => grants.answer(async () => auth.handler(request))),
      options.proxyHeader,
    ),
    emailOf: browserReader(sessionOf, listed),
    sessionIdOf: async (headers) =>
      (await cliSessionIdOf(headers.authorization)) ??
      (await sessionOf(headers)).response?.session.id,
    cliPersonOf,
    mcpPersonOf: async (authorization) => {
      const cli = await cliPersonOf(authorization);
      if (cli !== undefined) {
        // The person's role decides the rest: only a developer reaches the developer profile.
        return { ...cli, via: "signin", profile: "developer" };
      }
      const app = await readToken(authorization);
      const email = app === undefined ? await readApiToken(authorization) : await listed(app.email);
      return email === undefined ? undefined : (app ?? { email, scope: "read", via: "token" });
    },
    tokenEmailOf: readApiToken,
    tokens,
    accounts: accountStore(auth, isListed),
    invites: invitesOf(options, async (email) => {
      const context = await auth.$context;
      return (await context.internalAdapter.findUserByEmail(email)) !== null;
    }),
    mcpChallenge: mcpChallenge(baseUrl),
  };
}
