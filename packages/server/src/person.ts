// Who is viewing. People sign in (sign-in.ts), and scripts send a personal API token. When the web
// server's address is this machine and no public address reaches it, the picker works too, so a
// developer can see what each person sees: `?as=email` on any page, kept in a cookie for the
// page's API calls, with the header's picker listing the people in access.yaml. A web server at
// any other address has no picker.
import {
  failure,
  listPeople,
  parseAccess,
  pickerIsOn,
  readAccessFile,
  RENDER_COOKIE,
  verifyRenderToken,
  type Access,
  type Config,
  type RenderClaims,
  type RenderScope,
  type Session,
} from "@dipper/core";
import type { McpPerson } from "@dipper/mcp-server";
import { Router, type Request, type Response } from "express";
import type { Profile, SignIn } from "./sign-in.ts";

const COOKIE = "dipper_as";

/** What a request says about who made it. */
type Asked = Pick<Request, "query" | "headers">;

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
  const people = listPeople(await readAccessFile(config.repoDir));
  return people.some((person) => person.toLowerCase() === claims.email.toLowerCase())
    ? claims
    : undefined;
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

/** Who a request is made as, and how Dipper knows. */
export interface RequestPerson {
  readonly email: string;
  /**
   * Someone signed in, or picked on this machine, changes things, and only someone signed in, and
   * so with a session, manages tokens. Personal API tokens and headless render tokens only read.
   */
  readonly via: "picker" | "session" | "token" | "render";
  /** What a render token was minted to draw, when `via === "render"`. */
  readonly renderScope?: RenderScope;
}

const requestPersonOf = (
  via: RequestPerson["via"],
  email: string | undefined,
): RequestPerson | undefined => (email === undefined ? undefined : { email, via });

/**
 * Finds who a request is made as: a valid headless render token first (so an app input named `as`
 * cannot override a tokenized capture on a loopback server), else the picked person when the
 * picker works, else who signed in, else the owner of the personal API token the request sends.
 */
export function identify(
  config: Config,
  signIn: SignIn | undefined,
): (request: Asked) => Promise<RequestPerson | undefined> {
  const picker = pickerIsOn(config);
  return async (request) => {
    const render = await renderClaimsOf(config, request);
    if (render !== undefined) {
      return { email: render.email, via: "render", renderScope: render.scope };
    }
    const picked = picker ? personOf(request) : undefined;
    if (picked !== undefined) {
      return { email: picked, via: "picker" };
    }
    const session = await signIn?.emailOf(request.headers);
    if (session !== undefined) {
      return { email: session, via: "session" };
    }
    return requestPersonOf("token", await signIn?.tokenEmailOf(request.headers.authorization));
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
 * they can as on the page (concept/commands.md), else the person whose access token or personal
 * API token the app sends, who may change things only with an app's token granted `write`. Each
 * says how it connected, since a read-only personal token isn't shown the write tools.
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
  readonly signedIn: Profile | undefined;
  /** The person a headless render token draws as, when neither picked nor signed in. */
  readonly rendered?: string | undefined;
  readonly methods: SignIn["methods"];
}

/**
 * The listed people, in the file's order, with each one's role, whether they are an admin, and
 * whether the account is Dipper's support account.
 */
function pickable(access: Access): Session["people"] {
  const support = new Set(access.support);
  return access.people.map(({ email, role, admin }) => ({
    email,
    role,
    admin,
    ...(support.has(email) ? { support: true } : {}),
  }));
}

/** The name and picture of whoever signed in, unless the page shows a picked person. */
function ownProfile(
  picked: string | undefined,
  signedIn: Profile | undefined,
): Pick<Session, "name" | "image"> {
  const own = picked === undefined ? signedIn : undefined;
  return {
    ...(own?.name === undefined ? {} : { name: own.name }),
    ...(own?.image === undefined ? {} : { image: own.image }),
  };
}

/**
 * Whether the viewing person is an admin or the support account, their role and groups, and the
 * admins who can change them.
 */
function accessOf(
  access: Access,
  current: string | null,
): Pick<Session, "admin" | "support" | "role" | "groups" | "admins"> {
  const person = access.people.find(
    (listed) => listed.email.toLowerCase() === current?.toLowerCase(),
  );
  return person === undefined
    ? { admin: false, role: null, groups: [], admins: [] }
    : {
        admin: person.admin,
        ...(access.support.includes(person.email) ? { support: true } : {}),
        role: person.role,
        groups: [...person.groups],
        admins: access.people.filter((listed) => listed.admin).map((listed) => listed.email),
      };
}

/** The page's session: who is viewing, and, for Settings, their profile, role, groups, and admins. */
export function sessionOf({
  access,
  picker,
  picked,
  signedIn,
  rendered,
  methods,
}: SessionFacts): Session {
  const current = picked ?? signedIn?.email ?? rendered ?? null;
  const parsed = parseAccess(access);
  return {
    current,
    signedIn: signedIn !== undefined,
    picked: picked !== undefined,
    ...ownProfile(picked, signedIn),
    ...accessOf(parsed, current),
    people: picker ? pickable(parsed) : [],
    methods: [...methods],
  };
}

/**
 * Keeps `?as=` in a cookie when the picker works, and tells the page who is viewing (sessionOf),
 * the people the picker offers, and the ways to sign in.
 */
export function personRoutes(config: Config, signIn: SignIn | undefined): Router {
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
    const render = await renderClaimsOf(config, request);
    const picked = render === undefined && picker ? personOf(request) : undefined;
    const signedIn = render === undefined ? await signIn?.profileOf(request.headers) : undefined;
    const rendered = render?.email;
    const access = await readAccessFile(config.repoDir);
    const methods = signIn?.methods ?? [];
    response.json({
      ...sessionOf({ access, picker, picked, signedIn, rendered, methods }),
      ...(config.sampleDataHealth === true ? { sampleDataHealth: true } : {}),
    });
  });
  return router;
}
