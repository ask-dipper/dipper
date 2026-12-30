// The only module that reads environment variables (oxlint.config.ts). Every setting a command
// needs is required: a missing one fails at startup instead of falling back to a default meant for
// another place. DIPPER_WEB_URL is optional, since only export.app and the web server use it.
// DIPPER_PUBLIC_URL is the optional HTTPS origin a hosting proxy or tunnel serves.
// DIPPER_CLIENT_IP_HEADER is optional: where that proxy names a visitor's address, X-Forwarded-For unless set.
// Sign-in is optional too: with no DIPPER_AUTH_SECRET, the web server on this machine uses the
// picker alone. With it, usage events and pins live in the sign-in database too. DIPPER_CLIENT
// and DIPPER_RELEASE, which name the client and the deployed version, are optional too. The in-app agent's settings are optional: without DIPPER_DATA_DIR its
// conversations live in memory and app drafts have nowhere to live, and DIPPER_PI_AUTH_FILE is only for a developer's own AI model
// login on this machine (concept/models-and-usage.md). DIPPER_OUTBOUND_PROXY_URL is optional as well: without it web.read reads no pages and no MCP server can be used.
// DIPPER_AI_PRIVATE_HOSTS is optional too: without it AI providers live only on the public internet, but for local development. An AI provider's own
// variable, such as OPENAI_API_KEY, is read only to say that the server has a key, and by aiServerKey to send it.
// DIPPER_AI_HOST_LIMIT is optional: what may be spent a month on those keys, as US dollars or none.
// So is the DIPPER_FEEDBACK_GITHUB_ pair: without it feedback.file files nothing. So is
// DIPPER_TYPESAFE_API_KEY: without it the chat asks before every write, as it always did. And so is
// DIPPER_DAGSTER_URL: without it load.* lists and starts no loads. DIPPER_SANDBOX_IMAGE is too:
// code runs need it and DIPPER_SANDBOX_RUNTIME (such as runsc for gVisor). The opt-out
// DIPPER_SANDBOX_ALLOW_NO_RUNTIME=1 only applies in local development.
// The DIPPER_CONNECTORS_CONTRACT and DIPPER_SOURCE_SETTINGS_DIR pair is optional as well: without it
// source.* says sources aren't set up. DIPPER_CONNECTORS_CHANGELOG is optional too: without it
// toolkit.get gives the pinned version and no release notes. CUBEJS_DB_TYPE, Cube's own, says which warehouse's SQL
// Dipper writes into the model, and is DuckDB's when unset. With CUBEJS_DB_NAME and
// CUBEJS_DB_DUCKDB_EXTENSIONS, also Cube's own, it is what warehouse.get says of the warehouse.
// DIPPER_READ_WORKERS is optional: without it the web server answers every read on its main thread.
// DIPPER_HOST_URL and DIPPER_TOKEN are the CLI's own, for a Dipper on another machine.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { AI_PRESETS, aiPreset } from "./ai-presets.ts";
import { databaseConnection } from "./stack-database.ts";
import { warehouseSettings, type Warehouse, type WarehouseFacts } from "./warehouse-settings.ts";

/** What the host lets AI requests reach beside the public internet. */
export interface AiNetwork {
  /** Host names and IP addresses on the private network that a provider may have. */
  readonly privateHosts: readonly string[];
  /** Dipper runs on a developer's own machine, so loopback and private addresses are fine. */
  readonly local: boolean;
}

/** Where Dipper finds the library and the folder of settings files. */
export interface SourceSetup {
  /** The contract.json of the toolkit version the client pins. */
  readonly contract: string;
  /** Dipper Connectors' settings folder, as this machine sees it. */
  readonly settingsDir: string;
  /** The client repo, whose toolkit.env pins the toolkit version. */
  readonly repoDir: string;
}

/** How to reach Cube, which cube/client.ts makes a request's connection from. */
interface CubeSettings {
  /** Cube's REST API, such as http://localhost:4000/cubejs-api/v1. */
  readonly apiUrl: string;
  /** Cube's API secret, which signs each request's security context. */
  readonly secret: string;
  /** The warehouse Cube reads, whose SQL a member Dipper writes is in. Unset, it is DuckDB. */
  readonly warehouse?: Warehouse;
}

/** Where code runs: the image with Python and Dipper's module, and the runtime to run it under. */
export interface SandboxConfig {
  readonly image: string;
  readonly runtime?: string | undefined;
}

/** Sign-in for the web app, through Better Auth (concept/hosting.md). */
export interface AuthConfig {
  /** Signs sessions. At least 32 characters. */
  readonly secret: string;
  /** Sign-in with Google, when its OAuth client is set. */
  readonly google?: { readonly clientId: string; readonly clientSecret: string };
  /** Sign-in with an emailed link, sent through Postmark, when its token is set. */
  readonly email?: { readonly postmarkToken: string; readonly from: string };
}

export interface Config {
  /** The client repo that holds access.yaml and dipper.config.yaml. */
  readonly repoDir: string;
  readonly cube: CubeSettings;
  /**
   * The stack's Postgres, which keeps the action log, people's own settings and sign-ins. Unset,
   * nothing outlives the process, and shared changes and exports are refused.
   */
  readonly databaseUrl?: string;
  /**
   * Smokescreen, the stack's outbound proxy, such as http://127.0.0.1:4750. web.read and
   * MCP servers send every request through it. Unset, neither works
   * (concept/agent-runtime.md#untrusted-content, concept/mcp-servers.md#calling-a-tool).
   */
  readonly outboundProxyUrl?: string;
  /**
   * The stack's Dagster webserver, such as http://127.0.0.1:3000. load.* lists and starts loads
   * through it. Its API has no sign-in, so the address is one only the stack's network reaches.
   * Unset, load.* says loads aren't set up (concept/data-stack.md#loading).
   */
  readonly dagsterUrl?: string;
  /** Show Acme's sample runs and loads in the browser when Dagster is not connected. */
  readonly sampleDataHealth?: true;
  /**
   * The Docker image code runs use, and the runtime they run under. Unset, code.run says code runs
   * aren't set up (concept/sandbox.md).
   */
  readonly sandbox?: SandboxConfig;
  /** Why the sandbox is unavailable when `sandbox` is unset. */
  readonly sandboxUnavailable?: "no_image" | "no_runtime";
  /** Dipper's web server, such as http://127.0.0.1:5173. export.app opens its pages there. */
  readonly webUrl?: string;
  /**
   * The address people reach the web server at, such as the tunnel's, when it isn't webUrl. Sign-in
   * and /mcp use it, and the picker is off.
   */
  readonly publicUrl?: string;
  /** The request header a proxy on this machine names each visitor's address in, in lowercase. */
  readonly clientIpHeader?: string;
  /** Sign-in for the web app. Unset, the web server works only on this machine. */
  readonly auth?: AuthConfig;
  /** The client this stack serves, such as acme. Feedback issues and alerts' log lines name it. */
  readonly client?: string;
  /** The deployed version, such as a git commit. Feedback issues name it. */
  readonly release?: string;
  /**
   * Where the stack keeps its own files, such as the agent's conversations and app drafts in
   * <dataDir>/drafts. Unset, nothing is kept, and the draft commands say they need it.
   */
  readonly dataDir?: string;
  /**
   * Pi's login file, whose sign-ins pi-ai reads and refreshes itself, such as ~/.pi/agent/auth.json.
   * Only for a developer's own subscription on this machine. Unset, AI models use API keys.
   */
  readonly piAuthFile?: string;
  /**
   * Where feedback.file files issues: a GitHub token that may write issues in the repo, named as
   * owner/name. Unset, feedback.file says it isn't set up.
   */
  readonly feedback?: { readonly token: string; readonly repo: string };
  /**
   * TypeSafe's decision model, which says whether the person's own message asked for a write, so
   * the chat runs it without asking again (concept/commands.md). Unset, the chat always asks.
   */
  readonly decisions?: { readonly key: string; readonly model: string };
  /** The built-in AI providers the server has a key for, by ID, without the keys. Unset, none. */
  readonly aiServerKeys?: readonly string[];
  /**
   * What may be spent a month on the server's own AI keys, in US dollars, or `none` for any amount.
   * Unset, whoever hosts Dipper hasn't decided (concept/models-and-usage.md#caps).
   */
  readonly aiHostLimit?: number | "none";
  /**
   * The host names and addresses on the private network an AI provider may have. Unset, none
   * (concept/models-and-usage.md#providers-and-keys).
   */
  readonly aiPrivateHosts?: readonly string[];
  /** Local development, where an AI provider may be on this machine or its network. */
  readonly aiLocal?: true;
  /**
   * The connector library and settings folder (concept/connectors.md#adding-an-api-source): the
   * contract.json of the toolkit the client pins, and the folder its loaders read keys from. Unset,
   * source.* says sources aren't set up.
   */
  readonly sources?: SourceSetup;
  /**
   * Dipper Connectors' CHANGELOG.md, with a section for each released toolkit version, newer than the
   * pinned one included. Unset, toolkit.get gives no release notes.
   */
  readonly connectorsChangelog?: string;
  /**
   * What warehouse.get may say of the warehouse: its kind and the name of the database Cube reads,
   * from Cube's own settings, and nothing that signs in to it (warehouse-settings.ts).
   */
  readonly warehouse?: WarehouseFacts;
  /**
   * File holding an ISO-8601 timestamp for a local simulation's current time
   * (DIPPER_SIM_CLOCK_FILE). Only allowed on a local stack without DIPPER_PUBLIC_URL.
   */
  readonly simClockFile?: string;
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T/;

function readSimClock(file: string): Date {
  const text = readFileSync(file, "utf8").trim();
  const parsed = new Date(text);
  if (!ISO_TIMESTAMP.test(text) || Number.isNaN(parsed.getTime())) {
    throw new Error(`DIPPER_SIM_CLOCK_FILE (${file}) must contain an ISO-8601 timestamp.`);
  }
  return parsed;
}

/** Returns a clock reading `simClockFile`, or undefined when using the real wall clock. */
export function simClock(config: Pick<Config, "simClockFile">): (() => Date) | undefined {
  const file = config.simClockFile;
  return file === undefined ? undefined : () => readSimClock(file);
}

/** The workspace's current-time clock: simulated when DIPPER_SIM_CLOCK_FILE is set, else wall clock. */
export function clockOf(config: Pick<Config, "simClockFile">): () => Date {
  return simClock(config) ?? (() => new Date());
}

/**
 * The addresses the web server answers at, the one people reach it at first: DIPPER_PUBLIC_URL,
 * such as the tunnel's, then DIPPER_WEB_URL. Sign-in names the first in links and in the tokens it
 * gives apps, and the browser routes and /mcp accept each of them.
 */
export function serverAddresses(config: Pick<Config, "webUrl" | "publicUrl">): string[] {
  const { publicUrl, webUrl } = config;
  return [...new Set([publicUrl, webUrl].filter((url) => url !== undefined))];
}

/** The address people open Dipper's pages at: the public one, or else the web server's. */
export function pagesUrlOf(config: Config): string | undefined {
  return serverAddresses(config)[0];
}

/** Hostnames of this machine, as URL writes them. */
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Whether the web server's picker works: only when its address is this machine, and no other. Only
 * then does a page opened with `?as=` draw as that person, as export.app needs.
 */
export function pickerIsOn(config: Pick<Config, "publicUrl" | "webUrl">): boolean {
  return (
    config.publicUrl === undefined &&
    config.webUrl !== undefined &&
    LOCAL_HOSTS.has(new URL(config.webUrl).hostname)
  );
}

const NAMES = ["DIPPER_REPO", "DIPPER_CUBE_URL", "DIPPER_CUBE_SECRET"] as const;

type Env = Readonly<Record<string, string | undefined>>;

// Tools inherit ordinary OS settings. Do not send application or warehouse credentials to
// Chromium, Docker, or the client repo's git hooks. GIT_* would also select the wrong repo.
const SYSTEM_ENV = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
  "LC_MESSAGES",
  "TZ",
  "TERM",
  "XDG_RUNTIME_DIR",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "APPDATA",
  "LOCALAPPDATA",
  "SYSTEMROOT",
  "USERPROFILE",
  "PATHEXT",
  "COMSPEC",
  "WINDIR",
]);

const DOCKER_ENV = new Set([
  "DOCKER_HOST",
  "DOCKER_CONTEXT",
  "DOCKER_CONFIG",
  "DOCKER_API_VERSION",
  "DOCKER_TLS",
  "DOCKER_TLS_VERIFY",
  "DOCKER_CERT_PATH",
  "DOCKER_DEFAULT_PLATFORM",
  "SSH_AUTH_SOCK",
]);

/** The host Docker client may need its configured socket or certificates to reach the daemon. */
export function toolEnv(tool: "git" | "chromium" | "docker", env: Env = process.env): Env {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => SYSTEM_ENV.has(name.toUpperCase()) || (tool === "docker" && DOCKER_ENV.has(name)),
    ),
  );
}

/**
 * What a read worker may know of the environment: the machine's own settings, and those Node and
 * pg read themselves. Dipper's settings reach it in a message, without the secrets it can do
 * without.
 */
export function readWorkerEnv(env: Env = process.env): Env {
  return {
    ...toolEnv("chromium", env),
    ...Object.fromEntries(
      Object.entries(env).filter(
        ([name]) => /^PG[A-Z]+$/.test(name) || name === "NODE_COMPILE_CACHE",
      ),
    ),
  };
}

const MOST_READ_WORKERS = 8;

/**
 * How many worker threads the web server answers reads on, from DIPPER_READ_WORKERS. None unless
 * it is set: they keep small requests quick under load, but queries take longer and memory rises.
 * None without a database either, since the stores then live in the main thread's memory.
 */
export function readWorkerCount(
  config: Pick<Config, "databaseUrl">,
  env: Env = process.env,
): number {
  const asked = (env["DIPPER_READ_WORKERS"] ?? "").trim();
  if (asked !== "" && !(/^\d$/.test(asked) && Number(asked) <= MOST_READ_WORKERS)) {
    throw new Error(
      `DIPPER_READ_WORKERS must be a whole number from 0 to ${String(MOST_READ_WORKERS)}.`,
    );
  }
  return config.databaseUrl === undefined ? 0 : Number(asked);
}

function headerName(name: string, value: string): string {
  if (!/^[a-z][a-z0-9-]*$/iu.test(value)) {
    throw new Error(`${name} must be the name of one request header, such as cf-connecting-ip.`);
  }
  return value.toLowerCase();
}

function requiredConnection(env: Env) {
  const missing = NAMES.filter((name) => (env[name] ?? "") === "");
  if (missing.length > 0) {
    throw new Error(
      `Set ${missing.join(", ")}. The dipper script in dipper/package.json shows local values.`,
    );
  }
  const [repoDir = "", apiUrl = "", secret = ""] = NAMES.map((name) => env[name]);
  return { repoDir, apiUrl, secret };
}

/** The folder `dipper host` finds clients in by name: DIPPER_CLIENTS_DIR, or `beside` when unset. */
export function clientsFolder(beside: string, env: Env = process.env): string {
  const named = env["DIPPER_CLIENTS_DIR"] ?? "";
  return named === "" ? beside : named;
}

export function readConfig(env: Env = process.env, { development = true } = {}): Config {
  const { repoDir, apiUrl, secret } = requiredConnection(env);
  const origins = {
    ...optional(env, "DIPPER_WEB_URL", "webUrl", listenerOrigin),
    ...optional(env, "DIPPER_PUBLIC_URL", "publicUrl", publicOrigin),
    ...optional(env, "DIPPER_CLIENT_IP_HEADER", "clientIpHeader", headerName),
  };
  const localOrigin = localOrigins(origins);
  const local = development && localOrigin;
  const warehouse = warehouseSettings(env);
  const dagster = optional(env, "DIPPER_DAGSTER_URL", "dagsterUrl", httpUrl);
  const sampleDataHealth =
    env["DIPPER_SAMPLE_DATA_HEALTH"] === "1" && dagster.dagsterUrl === undefined;
  const cubeSql: Warehouse | undefined = warehouse.kind === "snowflake" ? "snowflake" : undefined;
  return {
    repoDir,
    cube: {
      apiUrl: httpUrl("DIPPER_CUBE_URL", apiUrl),
      secret,
      ...(cubeSql === undefined ? {} : { warehouse: cubeSql }),
    },
    ...origins,
    ...databaseSettings(env),
    ...authSettings(env),
    ...optional(env, "DIPPER_CLIENT", "client"),
    ...optional(env, "DIPPER_RELEASE", "release"),
    ...agentSettings(env, local),
    ...optional(env, "DIPPER_OUTBOUND_PROXY_URL", "outboundProxyUrl", httpUrl),
    ...dagster,
    ...(sampleDataHealth ? { sampleDataHealth: true } : {}),
    ...feedbackSettings(env),
    ...decisionSettings(env),
    ...aiSettings(env, local),
    ...sourceSettings(env, repoDir),
    ...optional(env, "DIPPER_CONNECTORS_CHANGELOG", "connectorsChangelog"),
    ...sandboxSettings(env, local),
    ...simClockSettings(env, localOrigin),
    warehouse,
  };
}

/** An image name or runtime, never one docker could read as an option. */
const DOCKER_NAME = /^[\w][\w./:@-]*$/;

// Docker's ordinary Linux runtimes share the host kernel. Operators must configure an
// isolated runtime on the sandbox daemon. A name alone cannot verify its installation.
const HOST_KERNEL_RUNTIMES = new Set([
  "",
  "runc",
  "default",
  "io.containerd.runc.v1",
  "io.containerd.runc.v2",
]);

/** A hosted stack without an isolated runtime can still serve requests that need no sandbox. */
function sandboxSettings(env: Env, local: boolean): Pick<Config, "sandbox" | "sandboxUnavailable"> {
  const image = env["DIPPER_SANDBOX_IMAGE"] ?? "";
  if (image === "") {
    return { sandboxUnavailable: "no_image" };
  }
  if (!DOCKER_NAME.test(image)) {
    throw new Error(`DIPPER_SANDBOX_IMAGE isn't a Docker name: ${image}`);
  }
  const runtime = env["DIPPER_SANDBOX_RUNTIME"] ?? "";
  if (!local && HOST_KERNEL_RUNTIMES.has(runtime)) {
    return { sandboxUnavailable: "no_runtime" };
  }
  if (runtime !== "") {
    if (!DOCKER_NAME.test(runtime)) {
      throw new Error(`DIPPER_SANDBOX_RUNTIME isn't a Docker name: ${runtime}`);
    }
    return { sandbox: { image, runtime } };
  }
  if (env["DIPPER_SANDBOX_ALLOW_NO_RUNTIME"] === "1") {
    return { sandbox: { image } };
  }
  throw new Error(
    "Set DIPPER_SANDBOX_RUNTIME (such as runsc for gVisor) when DIPPER_SANDBOX_IMAGE is set, or DIPPER_SANDBOX_ALLOW_NO_RUNTIME=1 for local development.",
  );
}

/** The connector library and settings folder, left out unless both are set. */
function sourceSettings(env: Env, repoDir: string): Pick<Config, "sources"> {
  const found = pair(env, "DIPPER_CONNECTORS_CONTRACT", "DIPPER_SOURCE_SETTINGS_DIR");
  if (found === undefined) {
    return {};
  }
  const [contract, settingsDir] = found;
  return { sources: { contract, settingsDir, repoDir } };
}

/** A private CLI can have no web address. A public address rules out local development defaults. */
function localOrigins({ webUrl, publicUrl }: Pick<Config, "webUrl" | "publicUrl">): boolean {
  return (
    publicUrl === undefined && (webUrl === undefined || LOCAL_HOSTS.has(new URL(webUrl).hostname))
  );
}

/** Optional simulated clock file, only permitted on a local stack without DIPPER_PUBLIC_URL. */
function simClockSettings(env: Env, localOrigin: boolean): Pick<Config, "simClockFile"> {
  const file = (env["DIPPER_SIM_CLOCK_FILE"] ?? "").trim();
  if (file === "") {
    return {};
  }
  if (!localOrigin) {
    throw new Error(
      "DIPPER_SIM_CLOCK_FILE is only allowed on a local stack without DIPPER_PUBLIC_URL.",
    );
  }
  if (!isAbsolute(file)) {
    throw new Error("DIPPER_SIM_CLOCK_FILE must be an absolute path.");
  }
  return { simClockFile: file };
}

/** The in-app agent's settings, each left out when unset. */
function agentSettings(env: Env, personal: boolean): Pick<Config, "dataDir" | "piAuthFile"> {
  const piAuthFile = env["DIPPER_PI_AUTH_FILE"] ?? "";
  return {
    ...optional(env, "DIPPER_DATA_DIR", "dataDir"),
    ...(personal && piAuthFile !== "" ? { piAuthFile } : {}),
  };
}

/** The stack's database, which a Dipper without sign-in uses too. */
function databaseSettings(env: Env): Pick<Config, "databaseUrl"> {
  const url = env["DIPPER_AUTH_DATABASE_URL"] ?? "";
  return url === ""
    ? {}
    : { databaseUrl: databaseConnection(url, env["DIPPER_AUTH_DATABASE_PASSWORD_FILE"]) };
}

/** The sign-in settings, left out when DIPPER_AUTH_SECRET is unset. */
function authSettings(env: Env): Pick<Config, "auth"> {
  const secret = env["DIPPER_AUTH_SECRET"] ?? "";
  if (secret === "") {
    return {};
  }
  if (secret.length < 32) {
    throw new Error("DIPPER_AUTH_SECRET needs at least 32 characters.");
  }
  if ((env["DIPPER_AUTH_DATABASE_URL"] ?? "") === "") {
    throw new Error("Set DIPPER_AUTH_DATABASE_URL whenever DIPPER_AUTH_SECRET is set.");
  }
  const google = pair(env, "DIPPER_GOOGLE_CLIENT_ID", "DIPPER_GOOGLE_CLIENT_SECRET");
  const email = pair(env, "DIPPER_POSTMARK_TOKEN", "DIPPER_EMAIL_FROM");
  if (google === undefined && email === undefined) {
    throw new Error("Set Google's client or Postmark's token, so people have a way to sign in.");
  }
  return {
    auth: {
      secret,
      ...(google === undefined ? {} : { google: { clientId: google[0], clientSecret: google[1] } }),
      ...(email === undefined ? {} : { email: { postmarkToken: email[0], from: email[1] } }),
    },
  };
}

/** A GitHub repo as owner/name. */
const GITHUB_REPO = /^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/;

/**
 * Where feedback.file files issues, left out when neither setting is set. Errors name the setting
 * and never the token.
 */
function feedbackSettings(env: Env): Pick<Config, "feedback"> {
  // The wizard uses a separate pair so older pinned releases cannot pick up new credentials.
  const set =
    pair(env, "DIPPER_PRIVATE_FEEDBACK_TOKEN", "DIPPER_PRIVATE_FEEDBACK_REPO") ??
    pair(env, "DIPPER_FEEDBACK_GITHUB_TOKEN", "DIPPER_FEEDBACK_GITHUB_REPO");
  if (set === undefined) {
    return {};
  }
  const [token, repo] = set;
  if (!GITHUB_REPO.test(repo)) {
    throw new Error("The feedback repository must be a GitHub repo as owner/name.");
  }
  return { feedback: { token, repo } };
}

/**
 * The Jev release the chat's questions were tuned on. jev-latest moves when TypeSafe releases a
 * model, which would shift what counts as a clear yes.
 */
const JEV_MODEL = "jev-1.14.0";

/** The Jev release to ask, whoever entered TypeSafe's key. */
export function jevModel(env: Env = process.env): string {
  const model = env["DIPPER_JEV_MODEL"] ?? "";
  return model === "" ? JEV_MODEL : model;
}

/** TypeSafe's key and the Jev release to ask, left out when the key is unset. */
export function decisionSettings(env: Env = process.env): Pick<Config, "decisions"> {
  const key = (env["DIPPER_TYPESAFE_API_KEY"] ?? "").trim();
  if (key === "") {
    return {};
  }
  return {
    decisions: {
      key,
      model: jevModel(env),
    },
  };
}

const isSet = (env: Env, name: string): boolean => (env[name] ?? "").trim() !== "";

/** A host name or IP address alone, with no scheme, port or path. */
const BARE_HOST = /^(?:[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?|\[?[0-9a-f:]*:[0-9a-f:.]*\]?)$/iu;

/** An amount in US dollars, such as 50 or 12.50. */
const USD = /^\d{1,9}(?:\.\d{1,2})?$/u;

/** What the host lets the workspace spend a month on the server's own keys. */
function hostLimit(env: Env): Pick<Config, "aiHostLimit"> {
  const text = (env["DIPPER_AI_HOST_LIMIT"] ?? "").trim();
  if (text === "") {
    return {};
  }
  if (text !== "none" && !USD.test(text)) {
    throw new Error(
      "DIPPER_AI_HOST_LIMIT must be US dollars a month, such as 50 or 12.50, or none for no limit.",
    );
  }
  return { aiHostLimit: text === "none" ? "none" : Number(text) };
}

/** Which AI providers the server has a key for, and which private hosts one may live on. */
function aiSettings(
  env: Env,
  onThisMachine: boolean,
): Pick<Config, "aiServerKeys" | "aiHostLimit" | "aiPrivateHosts" | "aiLocal"> {
  const keys = AI_PRESETS.filter(({ envVars }) => envVars.some((name) => isSet(env, name)));
  const hosts = (env["DIPPER_AI_PRIVATE_HOSTS"] ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter((host) => host !== "");
  const wrong = hosts.find((host) => !BARE_HOST.test(host));
  if (wrong !== undefined) {
    throw new Error(
      "DIPPER_AI_PRIVATE_HOSTS takes host names or IP addresses with commas between them, such as ollama.internal,10.0.0.8, and no scheme, port or path.",
    );
  }
  return {
    ...(keys.length === 0 ? {} : { aiServerKeys: keys.map(({ id }) => id) }),
    ...hostLimit(env),
    ...(hosts.length === 0 ? {} : { aiPrivateHosts: hosts }),
    ...(onThisMachine ? { aiLocal: true } : {}),
  };
}

/** What the config lets AI requests reach beside the public internet. */
export function aiNetworkOf({
  aiPrivateHosts: privateHosts = [],
  aiLocal,
}: Pick<Config, "aiPrivateHosts" | "aiLocal">): AiNetwork {
  return { privateHosts, local: aiLocal === true };
}

/**
 * The API key the server has for a built-in AI provider, only for code that sends it. Undefined
 * where there is none, or where pi-ai would use a token set beside it, such as
 * ANTHROPIC_AUTH_TOKEN, which it reads and sends itself.
 */
export function aiServerKey(provider: string, env: Env = process.env): string | undefined {
  const preset = aiPreset(provider);
  const name = preset?.envVars.find((each) => isSet(env, each));
  return name === undefined || name !== preset?.keyVar ? undefined : env[name]?.trim();
}

/** Two settings that only work together: both values, or undefined when neither is set. */
function pair(env: Env, first: string, second: string): readonly [string, string] | undefined {
  const values = [env[first] ?? "", env[second] ?? ""] as const;
  if (values[0] === "" && values[1] === "") {
    return undefined;
  }
  if (values[0] === "" || values[1] === "") {
    throw new Error(`Set ${first} and ${second} together.`);
  }
  return values;
}

/** The URL without trailing slashes. Throws if it isn't an http or https URL. */
function httpUrl(name: string, url: string): string {
  if (!/^https?:$/.test(URL.parse(url)?.protocol ?? "")) {
    throw new Error(`${name} isn't an http or https URL.`);
  }
  return url.replace(/\/+$/, "");
}

const BARE_ORIGIN = /^https?:\/\/[^/?#@\\\s]+\/*$/iu;

/** The origin of a URL that is only a scheme, a host and an optional port. */
function bareOrigin(value: string): URL | undefined {
  const url = URL.parse(value);
  return url === null || !BARE_ORIGIN.test(value) ? undefined : url;
}

/**
 * The address the web server listens on, which carries sign-in links and tokens when no public
 * address stands in front of it. Only this machine can use HTTP.
 */
function listenerOrigin(name: string, value: string): string {
  const url = bareOrigin(value);
  if (url === undefined || (url.protocol !== "https:" && !LOCAL_HOSTS.has(url.hostname))) {
    throw new Error(
      `${name} must be an HTTPS origin without credentials, a path, a query or a fragment. Only loopback can use HTTP.`,
    );
  }
  return url.origin;
}

/**
 * The one address people and MCP clients reach a hosted workspace at (concept/hosting.md). It is
 * always HTTPS, on this machine too: HTTP belongs to the listener behind the proxy.
 */
function publicOrigin(name: string, value: string): string {
  const url = bareOrigin(value);
  if (url?.protocol !== "https:") {
    throw new Error(
      `${name} must be an HTTPS origin without credentials, a path, a query or a fragment. HTTP is only for DIPPER_WEB_URL on loopback.`,
    );
  }
  return url.origin;
}

/** The setting under the key, as `parse` reads it, or nothing when it is unset. */
function optional<K extends string>(
  env: Env,
  name: string,
  key: K,
  parse = (_name: string, value: string): string => value,
): Partial<Record<K, string>> {
  const value = env[name] ?? "";
  const set: Partial<Record<K, string>> = {};
  if (value !== "") {
    set[key] = parse(name, value);
  }
  return set;
}

/** What the CLI reads to find the Dipper its commands go to (concept/commands.md#the-cli). */
export interface ClientSettings {
  /** Where the CLI keeps its sign-ins, such as ~/.config/dipper. */
  readonly configDir: string;
  /** DIPPER_HOST_URL: the Dipper to use, by address or saved name, in place of the saved one. */
  readonly host?: string;
  /** DIPPER_TOKEN: a personal token to send in place of a saved sign-in, such as in CI. */
  readonly token?: string;
  /** The environment for a browser or another program the CLI opens, without Dipper's settings. */
  readonly programEnv: Env;
  /** Whether a browser the CLI opens would show on this person's screen. */
  readonly hasDisplay: boolean;
}

export function clientSettings(
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
): ClientSettings {
  const { DIPPER_HOST_URL: host = "", DIPPER_TOKEN: token = "" } = env;
  const { XDG_CONFIG_HOME: xdg = "" } = env;
  // The XDG spec says to ignore a relative folder.
  const base = isAbsolute(xdg) ? xdg : join(env["HOME"] ?? homedir(), ".config");
  return {
    configDir: join(base, "dipper"),
    ...(host === "" ? {} : { host }),
    ...(token === "" ? {} : { token }),
    programEnv: Object.fromEntries(
      Object.entries(env).filter(([name]) => !name.startsWith("DIPPER_")),
    ),
    hasDisplay: hasDisplay(env, platform),
  };
}

/** Over SSH, or on a Linux server, a browser would open where nobody looks. */
function hasDisplay(env: Env, platform: NodeJS.Platform): boolean {
  const set = (name: string) => (env[name] ?? "") !== "";
  if (set("CI") || set("SSH_CONNECTION")) {
    return false;
  }
  return platform === "darwin" || platform === "win32" || set("DISPLAY") || set("WAYLAND_DISPLAY");
}

/** The disposable Acme that stack/test.sh prepared for this test run. */
export function readTestStack(env: Env = process.env): Config & {
  databaseUrl: string;
  outboundProxyUrl: string;
  sandbox: SandboxConfig;
} {
  const required = (key: string): string => {
    const value = env[`DIPPER_TEST_${key}`];
    if (value === undefined || value === "") {
      throw new Error(`Missing DIPPER_TEST_${key}. Run pnpm test:stack.`);
    }
    return value;
  };
  return {
    repoDir: required("REPO"),
    dataDir: required("DATA_DIR"),
    cube: { apiUrl: required("CUBE_URL"), secret: "local-dev-only" },
    outboundProxyUrl: required("PROXY_URL"),
    databaseUrl: required("DATABASE_URL"),
    sandbox: { image: required("SANDBOX_IMAGE") },
  };
}
