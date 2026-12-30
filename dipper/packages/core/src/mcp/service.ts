// The MCP servers' live side: who is signed in to which, what tools each has, and calling one
// (concept/mcp-servers.md). A process keeps one, since it holds the sign-ins in progress. What a
// person may run is decided in the commands, which read mcp.yaml on each call.
import { type AuthProvider, type FetchLike, UnauthorizedError } from "@modelcontextprotocol/client";
import { CommandError } from "../errors.ts";
import { inTurn } from "../in-turn.ts";
import {
  type CallLimits,
  callTool,
  listTools,
  selfOf,
  type McpAnswer,
  type McpConnection,
  type McpTool,
} from "./client.ts";
import { failureOf, MCP_SIGN_INS, refusedSignIn } from "./failures.ts";
import type { McpServer } from "./file.ts";
import { findIcon, type McpIcon, type McpSelf } from "./icon.ts";
import { KNOWN_MCP_SERVERS, sharedProvider, withClientOf } from "./known.ts";
import {
  askToSignIn,
  type Answer,
  type Attempt,
  completeSignIn,
  type McpAddresses,
  newAttempt,
  providerHost,
  registeredClient,
  renewedTokens,
  signInHint,
  withoutSecret,
} from "./oauth.ts";
import type { McpRecords, SecretRecord } from "./records.ts";
import type { McpPage, McpSaved, McpStatus } from "./schema.ts";
import { signInFetch } from "./sign-in-fetch.ts";
import { WORKSPACE } from "../keychain/store.ts";

const LIST_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 60_000;
const SIGN_IN_TIMEOUT_MS = 30_000;
/** How long a server's tools are remembered. Its own marks on them can change. */
const TOOLS_FOR_MS = 5 * 60_000;
const ICON_TIMEOUT_MS = 15_000;
/** How long a picture is kept, and how long before one that wasn't found is looked for again. */
const ICON_FOR_MS = 24 * 60 * 60_000;
const NO_ICON_FOR_MS = 60 * 60_000;
const ATTEMPT_FOR_MS = 10 * 60_000;

export interface McpCall {
  readonly tool: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

/** Who calls, and when they stop waiting. People are emails in lowercase. */
interface McpCaller {
  readonly person: string;
  readonly signal?: AbortSignal | undefined;
}

export interface McpServers {
  /** Whether Dipper has a way to reach any server here. */
  readonly reachable: boolean;
  /** The address providers send people back to, for an admin to register. */
  readonly redirectUrl?: string | undefined;
  /** The client people sign in to Dipper with, which no server may use. */
  readonly signInClientId?: string | undefined;
  readonly status: (server: McpServer, person: string) => Promise<McpStatus>;
  /** The picture to show beside its name, if one is found. */
  readonly icon: (server: McpServer) => Promise<McpIcon | undefined>;
  /** Who saved the server's key or client secret, and when. */
  readonly secret: (server: McpServer) => Promise<McpSaved | undefined>;
  readonly tools: (server: McpServer, caller: McpCaller) => Promise<readonly McpTool[]>;
  readonly call: (server: McpServer, caller: McpCaller, call: McpCall) => Promise<McpAnswer>;
  /** The host a client secret would be sent to, for an admin to check before saving it. */
  readonly provider: (server: McpServer) => Promise<string>;
  readonly saveSecret: (server: McpServer, saved: NewSecret) => Promise<void>;
  readonly removeSecret: (server: McpServer) => Promise<void>;
  /**
   * Deletes the client secret a server shared, once none of the servers given uses that client.
   * Once none uses any client of the provider's, all its secrets go, so none outlives its servers.
   */
  readonly removeUnused: (server: McpServer, servers: readonly McpServer[]) => Promise<void>;
  /** Ends the sign-ins to a server that are in progress, as when it gets another client. */
  readonly endSignIns: (id: string) => void;
  /** The provider's page to send the person to. */
  readonly startSignIn: (server: McpServer, from: SignInStart) => Promise<string>;
  /** The person came back from the provider. */
  readonly finishSignIn: (person: string, back: SignInAnswer) => Promise<SignedIn>;
  readonly signOut: (server: McpServer, person: string) => Promise<void>;
  /** Forgets every sign-in the person has, as when they lose access. */
  readonly forgetPerson: (person: string) => Promise<void>;
  /** Forgets everyone's sign-ins and the key for a server that was removed. */
  readonly forgetServer: (id: string) => Promise<void>;
}

interface NewSecret {
  readonly secret: string;
  readonly by: string;
  /** For a client secret, the provider's host as the admin saw it. */
  readonly provider?: string | undefined;
}

interface SignInStart {
  readonly person: string;
  readonly page: McpPage;
}

interface SignInAnswer {
  readonly state: string;
  readonly code?: string | undefined;
  readonly iss?: string | undefined;
  readonly error?: string | undefined;
}

interface SignedIn {
  readonly server: McpServer;
  readonly page: McpPage;
}

export interface McpServersOptions {
  readonly records: McpRecords;
  /** Every request goes through it. Unset, there is no outbound proxy, and nothing is reached. */
  readonly fetch: FetchLike | undefined;
  /** Unset where people have no address to come back to. */
  readonly addresses: McpAddresses | undefined;
  readonly signInClientId?: string | undefined;
  readonly now?: () => Date;
}

function needsClient(
  server: McpServer,
  secret: SecretRecord | undefined,
  signInClientId: string | undefined,
): boolean {
  if (server.clientId !== undefined && server.clientId === signInClientId) {
    return true;
  }
  const known = KNOWN_MCP_SERVERS.find(({ url }) => url === server.url);
  return known?.needsClient === true && (server.clientId === undefined || secret === undefined);
}

/** Whose view of a server's tools it is. Each person may see others, when they sign in. */
const viewer = (server: McpServer, person: string): string =>
  server.signIn === "person" ? person : WORKSPACE;

interface Pending {
  readonly attempt: Attempt;
  readonly person: string;
  readonly page: McpPage;
  readonly until: number;
}

interface RememberedIcon {
  readonly icon: Promise<McpIcon | undefined>;
  until: number;
}

interface Remembered {
  readonly tools: readonly McpTool[];
  readonly until: number;
}

class LiveMcpServers implements McpServers {
  readonly redirectUrl: string | undefined;
  readonly signInClientId: string | undefined;
  readonly reachable: boolean;
  readonly #records: McpRecords;
  readonly #fetch: FetchLike | undefined;
  readonly #addresses: McpAddresses | undefined;
  readonly #now: () => Date;
  readonly #pending = new Map<string, Pending>();
  /** Pictures, and what servers said of themselves, by the server's address. */
  readonly #icons = new Map<string, RememberedIcon>();
  readonly #selves = new Map<string, McpSelf>();
  readonly #tools = new Map<string, Remembered>();
  /** How often each person was forgotten, so a sign-in that ends just after isn't kept. */
  readonly #forgotten = new Map<string, number>();

  constructor(options: McpServersOptions) {
    const { records, fetch, addresses, signInClientId, now = () => new Date() } = options;
    this.signInClientId = signInClientId;
    this.redirectUrl = addresses?.redirectUrl;
    this.reachable = fetch !== undefined;
    this.#records = records;
    this.#fetch = fetch;
    this.#addresses = addresses;
    this.#now = now;
  }

  async status(server: McpServer, person: string): Promise<McpStatus> {
    if (this.#fetch === undefined) {
      return { state: "unavailable" };
    }
    if (server.signIn === "none") {
      return { state: "ready" };
    }
    const secret = await this.#records.secret(server);
    if (server.signIn === "key") {
      return { state: secret === undefined ? "needs_key" : "ready" };
    }
    const signIn = await this.#records.signIn(server, person);
    if (signIn !== undefined) {
      return { state: "ready", since: signIn.at };
    }
    return { state: needsClient(server, secret, this.signInClientId) ? "needs_client" : "sign_in" };
  }

  async icon(server: McpServer): Promise<McpIcon | undefined> {
    if (this.#fetch === undefined) {
      return undefined;
    }
    const now = this.#now().getTime();
    const remembered = this.#icons.get(server.url);
    if (remembered !== undefined && remembered.until > now) {
      return remembered.icon;
    }
    const icon = this.#findIcon(server, this.#fetch);
    const kept = { icon, until: now + NO_ICON_FOR_MS };
    this.#icons.set(server.url, kept);
    if ((await icon) !== undefined) {
      kept.until = now + ICON_FOR_MS;
    }
    return icon;
  }

  async #findIcon(server: McpServer, fetch: FetchLike): Promise<McpIcon | undefined> {
    const signal = AbortSignal.timeout(ICON_TIMEOUT_MS);
    const limited: FetchLike = async (url, init) =>
      fetch(url, {
        ...init,
        signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]),
      });
    const limits = { timeoutMs: ICON_TIMEOUT_MS / 3 };
    // Asked with no sign-in or key, since the picture is everyone's.
    const self =
      this.#selves.get(server.url) ??
      (await selfOf({ server, fetch: limited }, limits).catch(() => undefined));
    return findIcon(server, self ?? {}, limited);
  }

  /** Keeps what a server says of itself to someone signed in, when it gives a picture. */
  readonly #heard = (server: McpServer, self: McpSelf): void => {
    if (self.icons === undefined || self.icons.length === 0) {
      return;
    }
    if (!this.#selves.has(server.url)) {
      this.#icons.delete(server.url);
    }
    this.#selves.set(server.url, self);
  };

  async secret(server: McpServer): Promise<McpSaved | undefined> {
    const saved = await this.#records.secret(server);
    return saved === undefined ? undefined : { by: saved.by, at: saved.at };
  }

  async tools(server: McpServer, { person, signal }: McpCaller): Promise<readonly McpTool[]> {
    const key = JSON.stringify([server.id, server.url, viewer(server, person)]);
    const now = this.#now().getTime();
    const remembered = this.#tools.get(key);
    if (remembered !== undefined && remembered.until > now) {
      return remembered.tools;
    }
    const heard = (self: McpSelf): void => {
      this.#heard(server, self);
    };
    const tools = await this.#asking(server, async () =>
      listTools(
        { ...(await this.#connection(server, person)), heard },
        { timeoutMs: LIST_TIMEOUT_MS, signal },
      ),
    );
    this.#tools.set(key, { tools, until: now + TOOLS_FOR_MS });
    return tools;
  }

  async call(server: McpServer, { person, signal }: McpCaller, call: McpCall): Promise<McpAnswer> {
    const limits: CallLimits = { timeoutMs: CALL_TIMEOUT_MS, signal };
    return this.#asking(server, async () =>
      callTool(await this.#connection(server, person), call, limits),
    );
  }

  async provider(server: McpServer): Promise<string> {
    return this.#asking(server, async () => {
      const hint = await signInHint(server, this.#timedFetch());
      return providerHost(server, hint, this.#timedFetch());
    });
  }

  async saveSecret(server: McpServer, { secret, by, provider }: NewSecret): Promise<void> {
    const at = this.#now().toISOString();
    const isClient = server.signIn === "person";
    // Asked again, since the page may have been open a while.
    if (isClient && (await this.provider(server)) !== provider) {
      const message = `${server.title} would send this secret to another address than the one shown. Reload the page and check it first.`;
      throw new CommandError("conflict", message);
    }
    await this.#records.saveSecret(server, {
      secret,
      by,
      at,
      ...(isClient ? { provider } : {}),
    });
    this.#forgetTools(server.id);
  }

  async removeSecret(server: McpServer): Promise<void> {
    await this.#records.removeSecret(server);
    this.#forgetTools(server.id);
  }

  async removeUnused(server: McpServer, servers: readonly McpServer[]): Promise<void> {
    const provider = sharedProvider(server);
    const users = withClientOf(server, servers);
    if (provider === undefined || users.some(({ clientId }) => clientId === server.clientId)) {
      return;
    }
    if (users.length === 0) {
      await this.#records.removeShared(provider);
    } else if (server.clientId !== undefined) {
      await this.#records.removeSecret(server);
    }
  }

  endSignIns(id: string): void {
    this.#dropAttempts(({ attempt }) => attempt.server.id === id);
  }

  async startSignIn(server: McpServer, { person, page }: SignInStart): Promise<string> {
    const addresses = this.#addresses;
    if (addresses === undefined) {
      const message = "Dipper has no web address for people to come back to after signing in.";
      throw new CommandError("not_set_up", message);
    }
    const secret = await this.#records.secret(server);
    if (needsClient(server, secret, this.signInClientId)) {
      const message = `An admin has to register Dipper with ${server.title} first, in Settings → MCP servers.`;
      throw new CommandError("not_set_up", message);
    }
    // A provider may have dropped the client Dipper registered, and then shows its own error page.
    // The person comes back and tries again, so a second try registers anew.
    const again = this.#dropAttempts(({ attempt, person: who }) =>
      attempt.server.id === server.id ? who === person : false,
    );
    const known = again ? undefined : await this.#knownClient(server, addresses);
    const client = registeredClient(server, secret?.secret) ?? known;
    const { attempt, url } = await this.#asking(server, async () => {
      const hint = await signInHint(server, this.#timedFetch());
      const begun = newAttempt({ server, addresses, client, hint });
      return { attempt: begun, url: await askToSignIn(begun, this.#signInFetch(secret)) };
    });
    this.#dropAttempts(({ until }) => until <= this.#now().getTime());
    const until = this.#now().getTime() + ATTEMPT_FOR_MS;
    this.#pending.set(attempt.state, { attempt, person, page, until });
    return url;
  }

  async finishSignIn(person: string, back: SignInAnswer): Promise<SignedIn> {
    const pending = this.#pending.get(back.state);
    // Someone else's sign-in stays theirs to finish.
    if (pending?.person !== person || pending.until <= this.#now().getTime()) {
      const message = `This sign-in ran out or was already used. Start again in ${MCP_SIGN_INS}.`;
      throw new CommandError("conflict", message);
    }
    this.#pending.delete(back.state);
    const { attempt, page } = pending;
    const { server } = attempt;
    const answer = answerIn(server, back);
    const forgotten = this.#forgotten.get(person);
    // The secret as it is now: an admin may have replaced or removed it since the person left.
    const secret = await this.#records.secret(server);
    if (attempt.client !== undefined) {
      const kept = withoutSecret(server, attempt.client);
      attempt.client = { ...kept, ...registeredClient(server, secret?.secret) };
    }
    const signIn = await this.#asking(server, async () =>
      completeSignIn(attempt, answer, this.#signInFetch(secret)),
    );
    await inTurn(this.#turn(server, person), undefined, async () => {
      if (this.#forgotten.get(person) !== forgotten) {
        throw new CommandError("forbidden", "You no longer have access to this workspace.");
      }
      await this.#records.saveSignIn(server, person, { ...signIn, at: this.#now().toISOString() });
    });
    if (server.clientId === undefined) {
      await this.#records.saveClient(server, attempt.addresses.redirectUrl, signIn.client);
    }
    this.#forgetTools(server.id);
    return { server, page };
  }

  async signOut(server: McpServer, person: string): Promise<void> {
    await inTurn(this.#turn(server, person), undefined, async () => {
      await this.#records.remove({ server: server.id, owner: person, kind: "tokens" });
    });
    this.#forgetTools(server.id);
  }

  async forgetPerson(person: string): Promise<void> {
    this.#forgotten.set(person, (this.#forgotten.get(person) ?? 0) + 1);
    this.#dropAttempts((pending) => pending.person === person);
    await this.#records.remove({ owner: person });
  }

  async forgetServer(id: string): Promise<void> {
    this.endSignIns(id);
    await this.#records.remove({ server: id });
    this.#forgetTools(id);
  }

  readonly #turn = (server: McpServer, person: string): string =>
    JSON.stringify(["mcp", server.id, person]);

  /** Drops the sign-ins in progress that match, and says whether there were any. */
  #dropAttempts(matches: (pending: Pending) => boolean): boolean {
    const dropped = [...this.#pending].filter(([, pending]) => matches(pending));
    for (const [state] of dropped) {
      this.#pending.delete(state);
    }
    return dropped.length > 0;
  }

  #forgetTools(id: string): void {
    const keys = [...this.#tools.keys()].filter((key) => key.startsWith(`[${JSON.stringify(id)},`));
    for (const key of keys) {
      this.#tools.delete(key);
    }
  }

  /** How Dipper is registered with the provider, unless that registration ran out. */
  async #knownClient(server: McpServer, { redirectUrl }: McpAddresses) {
    const client = await this.#records.client(server, redirectUrl);
    const until = client?.client_secret_expires_at ?? 0;
    return until === 0 || until * 1000 > this.#now().getTime() ? client : undefined;
  }

  #fetcher(): FetchLike {
    if (this.#fetch === undefined) {
      const message = "MCP servers aren't set up: Dipper needs its outbound proxy to reach them.";
      throw new CommandError("not_set_up", message);
    }
    return this.#fetch;
  }

  /** For what a sign-in sends, which may hold the client secret an admin saved. */
  #signInFetch(secret: SecretRecord | undefined): FetchLike {
    const signal = AbortSignal.timeout(SIGN_IN_TIMEOUT_MS);
    return signInFetch(this.#fetcher(), { signal, onlyTo: secret?.provider });
  }

  /** For finding out how to sign in, whose requests have no time limit of their own. */
  #timedFetch(): FetchLike {
    const fetch = this.#fetcher();
    const signal = AbortSignal.timeout(SIGN_IN_TIMEOUT_MS);
    return async (url, init) => fetch(url, { ...init, signal });
  }

  readonly #asking = async <T>(server: McpServer, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw failureOf(server, error);
    }
  };

  async #connection(server: McpServer, person: string): Promise<McpConnection> {
    const fetch = this.#fetcher();
    if (server.signIn === "none") {
      return { server, fetch };
    }
    if (server.signIn === "person") {
      return { server, fetch, auth: this.#signedIn(server, person) };
    }
    const saved = await this.#records.secret(server);
    if (saved === undefined) {
      const message = `${server.title} has no shared key. An admin saves it in Settings → MCP servers.`;
      throw new CommandError("not_set_up", message);
    }
    return server.keyHeader === undefined
      ? { server, fetch, auth: { token: async () => Promise.resolve(saved.secret) } }
      : { server, fetch, headers: { [server.keyHeader]: saved.secret } };
  }

  /**
   * The person's own sign-in. A refused one is renewed once, by one call at a time. A connection
   * may have two requests refused, and both wait for the same renewal.
   */
  #signedIn(server: McpServer, person: string): AuthProvider {
    let used: string | undefined;
    let renewal: Promise<void> | undefined;
    return {
      token: async () => {
        used = (await this.#records.signIn(server, person))?.tokens.access_token;
        return used;
      },
      onUnauthorized: async () => {
        const refused = used;
        renewal ??= inTurn(this.#turn(server, person), undefined, async () => {
          await this.#renew(server, person, refused);
        });
        await renewal;
      },
    };
  }

  async #renew(server: McpServer, person: string, refused: string | undefined): Promise<void> {
    const signIn = await this.#records.signIn(server, person);
    if (signIn === undefined) {
      throw refusedSignIn(server);
    }
    if (signIn.tokens.access_token !== refused) {
      // Another call renewed it while this one waited.
      return;
    }
    const tokens = await this.#renewed(server, person, signIn);
    // The person may have lost access while the provider answered.
    if ((await this.#records.signIn(server, person)) !== undefined) {
      await this.#records.saveSignIn(server, person, { ...signIn, tokens });
    }
  }

  async #renewed(
    server: McpServer,
    person: string,
    signIn: NonNullable<Awaited<ReturnType<McpRecords["signIn"]>>>,
  ) {
    const addresses = this.#addresses;
    if (signIn.tokens.refresh_token === undefined || addresses === undefined) {
      await this.#records.remove({ server: server.id, owner: person, kind: "tokens" });
      throw refusedSignIn(server);
    }
    const secret = await this.#records.secret(server);
    // Only the client the sign-in was made with can renew it. An admin may have saved it a new
    // secret since, removed it, or registered another client, and an old secret is never sent.
    const registered = registeredClient(server, secret?.secret);
    const same = registered?.client_id === signIn.client.client_id;
    const client = same ? { ...signIn.client, ...registered } : signIn.client;
    const hint = { metadataUrl: signIn.metadataUrl };
    const attempt = {
      ...newAttempt({ server, addresses, client, hint }),
      tokens: signIn.tokens,
    };
    try {
      return await renewedTokens(attempt, this.#signInFetch(same ? secret : undefined));
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        await this.#records.remove({ server: server.id, owner: person, kind: "tokens" });
        throw refusedSignIn(server, error);
      }
      throw error;
    }
  }
}

/** The code the provider sent back, or why it sent none. Its own words stay out of the message. */
function answerIn(server: McpServer, { code, iss, error }: SignInAnswer): Answer {
  if (code === undefined || error !== undefined) {
    const why =
      error === "access_denied" ? "The sign-in was declined." : "The sign-in didn't finish.";
    throw new CommandError("upstream", `${why} You aren't signed in to ${server.title}.`);
  }
  return { code, iss };
}

export function liveMcpServers(options: McpServersOptions): McpServers {
  return new LiveMcpServers(options);
}
