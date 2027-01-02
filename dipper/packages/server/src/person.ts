// Who is viewing. People sign in (sign-in.ts), and scripts send a personal API token. When the web
// server's address is this machine and no public address reaches it, the picker works too, so a
// developer can see what each person sees: `?as=email` on any page, kept in a cookie for the
// page's API calls, with the header's picker listing the people in access.yaml. A web server at
// any other address has no picker.
import {
  CommandError,
  contextFor,
  failure,
  accessLists,
  parseAccess,
  pickerIsOn,
  policyNamesOf,
  readAccessFile,
  RENDER_COOKIE,
  runCommand,
  verifyOperatorToken,
  verifyRenderToken,
  Whoami,
  type Access,
  type Config,
  type OpenStores,
  type RenderClaims,
  type Session,
  type RenderScope,
} from "@dipper/core";
import type { McpPerson } from "@dipper/mcp-server";
import { Router, type Request, type Response } from "express";
import { Value } from "typebox/value";
import { bearerOf } from "./bearer.ts";
import type { CliSignIn } from "./device-sign-in.ts";
import type { SignIn } from "./sign-in.ts";

const COOKIE = "dipper_as";

/** What a request says about who made it, and the reply that can renew their sign-in. */
type Asked = Pick<Request, "query" | "headers" | "res">;

function cookieOf(cookieHeader: string | undefined, name: string): string | undefined {
  const prefix = `${name}=`;
  const value = cookieHeader
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
  return value === undefined || value === "" ? undefined : value;
}

/** The picked person: `?as=` first, then the cookie. */
function personOf(request: Asked): string | undefined {
  const as = request.query["as"];
  if (typeof as === "string" && as !== "") {
    return as;
  }
  const value = cookieOf(request.headers.cookie, COOKIE);
  return value === undefined ? undefined : decodePicker(value);
}

/** Claims from a valid render cookie whose owner is still listed in access.yaml. */
async function renderClaimsOf(config: Config, request: Asked): Promise<RenderClaims | undefined> {
  if (config.auth === undefined) {
    return undefined;
  }
  const raw = cookieOf(request.headers.cookie, RENDER_COOKIE);
  if (raw === undefined) {
    return undefined;
  }
  const claims = verifyRenderToken(config.auth.secret, raw);
  if (claims === undefined) {
    return undefined;
  }
  return (await accessLists(config.repoDir, claims.email)) ? claims : undefined;
}

function decodePicker(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    if (!(error instanceof URIError)) {
      throw error;
    }
    return undefined;
  }
}

interface InteractivePerson {
  readonly via: "picker" | "session";
  readonly email: string;
}

/**
 * Someone signed in or picked on this machine can make changes. A CLI makes the changes its
 * sign-in allows, and one on the server's own machine sends an operator credential. A personal
 * token only reads, and a render token must name the page it can draw.
 */
export type RequestPerson =
  | InteractivePerson
  | ({ readonly via: "signin" } & CliSignIn)
  | { readonly via: "operator"; readonly email: string }
  | { readonly via: "token"; readonly email: string }
  | ({ readonly via: "render" } & RenderClaims);

export function isInteractive(person: RequestPerson | undefined): person is InteractivePerson {
  return person?.via === "picker" || person?.via === "session";
}

/** The person an operator credential in this Authorization header names. */
function operatorOf(config: Config, authorization: string | undefined): string | undefined {
  const token = bearerOf(authorization);
  return config.auth === undefined || token === undefined
    ? undefined
    : verifyOperatorToken(config.auth.secret, token)?.email;
}

/** Who a CLI's own credential names, ahead of any cookie, since a browser never sends one. */
async function cliPersonOf(
  config: Config,
  signIn: SignIn | undefined,
  { authorization }: Request["headers"],
): Promise<RequestPerson | undefined> {
  const operator = operatorOf(config, authorization);
  if (operator !== undefined) {
    return { email: operator, via: "operator" };
  }
  const cli = await signIn?.cliPersonOf(authorization);
  return cli === undefined ? undefined : { ...cli, via: "signin" };
}

/** The email of whoever signed in with this browser, whose cookie the reply renews when it is due. */
async function signedInTo(
  signIn: SignIn | undefined,
  { headers, res }: Asked,
): Promise<string | undefined> {
  return signIn?.emailOf(headers, (cookies) => res?.append("set-cookie", [...cookies]));
}

/**
 * Finds who a request is made as: a valid headless render token first (so an app input named `as`
 * cannot override a tokenized capture on a loopback server), else the picked person when the
 * picker works, else a CLI's credential, else who signed in, else the owner of the personal API
 * token the request sends.
 */
export function identify(
  config: Config,
  signIn: SignIn | undefined,
): (request: Asked) => Promise<RequestPerson | undefined> {
  const picker = pickerIsOn(config);
  return async (request) => {
    const render = await renderClaimsOf(config, request);
    if (render !== undefined) {
      return { ...render, via: "render" };
    }
    const picked = picker ? personOf(request) : undefined;
    if (picked !== undefined) {
      return { email: picked, via: "picker" };
    }
    const cli = await cliPersonOf(config, signIn, request.headers);
    if (cli !== undefined) {
      return cli;
    }
    const session = await signedInTo(signIn, request);
    if (session !== undefined) {
      return { email: session, via: "session" };
    }
    const email = await signIn?.tokenEmailOf(request.headers.authorization);
    return email === undefined ? undefined : { email, via: "token" };
  };
}

/**
 * Answers a request made as nobody. 401 only where signing in again helps, so the page can ask
 * for it (concept/interface.md). With no sign-in, a 403 that says to pick someone.
 */
export function refuseNobody(response: Response, signsIn: boolean): void {
  const message = signsIn ? "Sign in first." : "Pick who you are viewing as first.";
  response.status(signsIn ? 401 : 403).json(failure("forbidden", message));
}

/**
 * Finds who an MCP request acts as: the picked person when the picker works, who may change what
 * they can as on the page (concept/commands.md), else the person whose CLI sign-in, access token or
 * personal API token the request sends, who may change things only with a sign-in or an app's token
 * granted `write`. Each says how it connected, since a personal token isn't shown the write tools.
 */
export function identifyMcp(
  config: Config,
  signIn: SignIn | undefined,
): (request: Asked) => Promise<McpPerson | undefined> {
  const picker = pickerIsOn(config);
  return async (request) => {
    const picked = picker ? personOf(request) : undefined;
    return picked === undefined
      ? signIn?.mcpPersonOf(request.headers.authorization)
      : { email: picked, scope: "write", via: "picker" };
  };
}

interface SessionFacts {
  /** The text of access.yaml. */
  readonly access: string;
  readonly picker: boolean;
  /** The person picked, when the picker works. */
  readonly picked: string | undefined;
  /** The email of whoever signed in. */
  readonly signedIn: string | undefined;
  /** The person a headless render token draws as, when neither picked nor signed in. */
  readonly rendered?: string | undefined;
  /** What whoami says of the viewing person, when access.yaml lists them. */
  readonly who: Whoami | undefined;
  readonly methods: SignIn["methods"];
}

/**
 * The listed people, in the file's order, with each one's role, whether they are an admin, and
 * whether the account is Dipper's support account.
 */
function pickable(access: Access): Session["people"] {
  return access.people.map(({ email, role, admin, support }) => ({
    email,
    role,
    admin,
    ...(support ? { support } : {}),
  }));
}

/** The access a page shows for nobody, or for someone access.yaml doesn't list. */
const NO_ACCESS: Pick<Session, "admin" | "role" | "fluency" | "groups" | "admins"> = {
  admin: false,
  role: null,
  fluency: "plain",
  groups: [],
  admins: [],
};

/** What whoami says, in the shape the page reads: Cube takes groups and scopes as one list. */
function accessOf(
  who: Whoami,
): Pick<Session, "admin" | "support" | "role" | "fluency" | "groups" | "admins"> {
  return {
    admin: who.admin,
    ...(who.support ? { support: true } : {}),
    role: who.role,
    fluency: who.fluency,
    groups: policyNamesOf(who),
    admins: who.admins,
  };
}

/** The name and picture of whoever signed in, never of someone picked or drawn for. */
function ownProfile({ name, image }: Whoami): Pick<Session, "name" | "image"> {
  return { ...(name === undefined ? {} : { name }), ...(image === undefined ? {} : { image }) };
}

/** The page's session: who whoami says is viewing, and how they and others can sign in. */
export function sessionOf({
  access,
  picker,
  picked,
  signedIn,
  rendered,
  who,
  methods,
}: SessionFacts): Session {
  return {
    current: picked ?? signedIn ?? rendered ?? null,
    signedIn: signedIn !== undefined,
    picked: picked !== undefined,
    ...(who === undefined || picked !== undefined || signedIn === undefined ? {} : ownProfile(who)),
    ...(who === undefined ? NO_ACCESS : accessOf(who)),
    people: picker ? pickable(parseAccess(access)) : [],
    methods: [...methods],
  };
}

/** Runs whoami as the person, or answers undefined for someone access.yaml doesn't list. */
async function whoamiAs(
  config: Config,
  signIn: SignIn | undefined,
  stores: OpenStores,
  email: string | undefined,
  via: "picker" | "session" | "render",
): Promise<Whoami | undefined> {
  if (email === undefined) {
    return undefined;
  }
  const surface = { name: "web", via } as const;
  try {
    const context = await contextFor(config, email, surface, {
      accounts: signIn?.accounts,
      stores,
    });
    const reply = await runCommand("whoami", {}, context);
    return reply.ok ? Value.Parse(Whoami, reply.result) : undefined;
  } catch (error) {
    if (error instanceof CommandError && error.code === "forbidden") {
      return undefined;
    }
    throw error;
  }
}

/** Who is viewing, however the request says so, and what whoami says of them. */
async function viewerOf(
  config: Config,
  signIn: SignIn | undefined,
  stores: OpenStores,
  request: Request,
): Promise<Pick<SessionFacts, "picked" | "signedIn" | "rendered" | "who">> {
  const render = await renderClaimsOf(config, request);
  if (render !== undefined) {
    const { email } = render;
    const who = await whoamiAs(config, signIn, stores, email, "render");
    return { picked: undefined, signedIn: undefined, rendered: email, who };
  }
  const picked = pickerIsOn(config) ? personOf(request) : undefined;
  const signedIn = await signedInTo(signIn, request);
  const who = await (picked === undefined
    ? whoamiAs(config, signIn, stores, signedIn, "session")
    : whoamiAs(config, signIn, stores, picked, "picker"));
  return { picked, signedIn, who };
}

/**
 * Keeps `?as=` in a cookie when the picker works, and tells the page who is viewing (sessionOf),
 * the people the picker offers, and the ways to sign in.
 */
export function personRoutes(
  config: Config,
  signIn: SignIn | undefined,
  stores: OpenStores,
): Router {
  const router = Router();
  const picker = pickerIsOn(config);
  if (picker) {
    router.use(async (request, response, next) => {
      const as = request.query["as"];
      if (
        typeof as === "string" &&
        as !== "" &&
        (await renderClaimsOf(config, request)) === undefined
      ) {
        response.cookie(COOKIE, as, { httpOnly: false, sameSite: "strict", path: "/" });
      }
      next();
    });
  }
  router.get("/api/session", async (request, response) => {
    const viewer = await viewerOf(config, signIn, stores, request);
    const access = await readAccessFile(config.repoDir);
    const methods = signIn?.methods ?? [];
    response.json({
      ...sessionOf({ access, picker, methods, ...viewer }),
      ...(config.sampleDataHealth === true ? { sampleDataHealth: true } : {}),
    });
  });
  return router;
}

/** Whether the token was minted to draw this answer. */
export const drawsAnswer = (
  scope: RenderScope,
  { conversation, call }: { readonly conversation: string; readonly call: string },
): boolean =>
  scope.kind === "answer" && scope.conversation === conversation && scope.callId === call;
