// The steps of `dipper host setup`, in order. Each looks for what it would make and leaves it alone
// when it is there, so running the command again carries on where it stopped.
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { accountOf, PATH, type Account } from "./account.ts";
import type { Asked, Snowflake } from "./choices.ts";
import {
  clientEnv,
  credentialPath,
  filesOf,
  freeOffset,
  placesOf,
  portsAt,
  REGISTRY,
  SANDBOX_CONFIG,
  SANDBOX_FILES,
  SANDBOX_SERVICE,
  SANDBOX_SOCKET,
  tunnelFiles,
  type HostFile,
  servicesOf,
  tailscalePort,
  type Choices,
} from "./layout.ts";
import type { Machine } from "./machine.ts";
import { offsiteScript, offsiteUnit } from "./offsite.ts";
import {
  keepGiven,
  makePasswords,
  makeResultsFolder,
  makeSourceKey,
  type Given,
} from "./secrets.ts";

const ORIGIN = "https://github.com/ask-dipper/dipper.git";
const CLIENT_TOOLS = "docker git node pnpm uv jq lsof curl python3 flock";
const ROOT_TOOLS = "nft setfacl systemctl systemd-creds runuser setpriv";

export interface Context {
  /** The commit of Dipper this command runs from, which the client's checkout starts at. */
  readonly commit: string;
  /** The accounts that may reach the client's local ports, beside root and its own. */
  readonly admins: readonly number[];
}

/** Everything the machine is missing, so it can all be fixed at once. */
async function missing(machine: Machine, asked: Asked): Promise<readonly string[]> {
  const look = async (tool: string, where: readonly string[]) =>
    machine.run("env", [...where, "which", tool]).then(
      () => undefined,
      () => `${tool} isn't installed${where.length === 0 ? "" : ` in ${PATH}`}.`,
    );
  const own = [
    ROOT_TOOLS,
    ...(asked.url === undefined ? ["tailscale"] : []),
    ...(asked.copyTo === undefined ? [] : ["restic"]),
    ...(asked.tunnel === undefined ? [] : ["cloudflared"]),
  ].join(" ");
  const found = await Promise.all([
    ...CLIENT_TOOLS.split(" ").map(async (tool) => look(tool, [`PATH=${PATH}`])),
    ...own.split(" ").map(async (tool) => look(tool, [])),
  ]);
  return [...found, ...(await sandboxGaps(machine))].filter((each) => each !== undefined);
}

/** What stops this machine from having the Docker that runs people's code, which setup can make. */
async function sandboxGaps(machine: Machine): Promise<readonly string[]> {
  if (machine.exists(SANDBOX_SOCKET)) {
    return [];
  }
  if (machine.exists(SANDBOX_CONFIG)) {
    return [`The Docker for code runs has stopped. Run systemctl start ${SANDBOX_SERVICE}.`];
  }
  return machine.run("test", ["-x", "/usr/bin/runsc"]).then(
    () => [],
    () => ["gVisor's /usr/bin/runsc isn't installed (docs/new-client.md#prepare-the-machine)."],
  );
}

const Saved = Type.Object({
  client: Type.String(),
  timezone: Type.String(),
  admin: Type.String(),
  adminRole: Type.String(),
  offset: Type.Number(),
  url: Type.String(),
  tailscale: Type.Boolean(),
  // Left out by the releases that kept a client's data in DuckLake.
  snowflake: Type.Optional(
    Type.Object({
      account: Type.String(),
      database: Type.String(),
      warehouse: Type.String(),
      user: Type.String(),
      role: Type.String(),
      readerUser: Type.String(),
      readerRole: Type.String(),
    }),
  ),
});

/** What setup settled for a client, from the file that keeps it. */
export const readSaved = async (machine: Machine, path: string): Promise<Static<typeof Saved>> =>
  Value.Parse(Saved, JSON.parse(await machine.read(path)));

async function takenOffsets(machine: Machine): Promise<ReadonlySet<number>> {
  if (!machine.exists(REGISTRY)) {
    return new Set();
  }
  const names = (await machine.run("ls", [REGISTRY])).split("\n");
  const saved = names.filter((name) => name.endsWith(".json"));
  const all = await Promise.all(
    saved.map(async (name) => readSaved(machine, `${REGISTRY}/${name}`)),
  );
  return new Set(all.map(({ offset }) => offset));
}

/** The ports containers publish, even stopped ones, which need theirs back when they start. */
async function containerPorts(machine: Machine): Promise<readonly number[]> {
  const ids = (await machine.run("docker", ["ps", "--all", "--quiet"])).split("\n");
  if (ids[0] === "") {
    return [];
  }
  const format = "{{json .HostConfig.PortBindings}}";
  const bindings = await machine.run("docker", ["inspect", "--format", format, ...ids]);
  return [...bindings.matchAll(/"HostPort":"(\d+)"/gu)].map((match) => Number(match[1]));
}

/** The ports something on this machine listens on, or will. */
async function busyPorts(machine: Machine): Promise<ReadonlySet<number>> {
  const listeners = await machine.run("ss", ["-Hltn"]);
  const ports = listeners.split("\n").map((line) => /:(\d+)$/u.exec(line.split(/\s+/u)[3] ?? ""));
  return new Set([...ports.map((match) => Number(match?.[1])), ...(await containerPorts(machine))]);
}

const Tailnet = Type.Object({ Self: Type.Object({ DNSName: Type.String() }) });

async function tailscaleName(machine: Machine): Promise<string> {
  const status: unknown = JSON.parse(await machine.run("tailscale", ["status", "--json"]));
  return Value.Parse(Tailnet, status).Self.DNSName.replace(/\.$/u, "");
}

async function refuseTaken(machine: Machine, client: string): Promise<void> {
  const exists = await machine.run("id", ["-u", client]).then(
    () => true,
    () => false,
  );
  if (exists || machine.exists(placesOf(client).home)) {
    throw new Error(
      `This machine already has an account or folder named ${client} that setup didn't make.`,
    );
  }
}

/** The offset asked for, or the first whose ports nothing on this machine uses. */
async function offsetFor(machine: Machine, wanted: number | undefined): Promise<number> {
  const busy = await busyPorts(machine);
  const taken = await takenOffsets(machine);
  const offset = freeOffset(busy, taken, wanted === undefined ? undefined : [wanted]);
  if (offset === undefined && wanted !== undefined) {
    throw new Error(`Another program or client uses the ports of --offset ${String(wanted)}.`);
  }
  if (offset === undefined) {
    throw new Error("No port offset is free on this machine. Give one with --offset.");
  }
  return offset;
}

async function newChoices(
  machine: Machine,
  asked: Asked,
  snowflake: Snowflake | undefined,
): Promise<Choices> {
  const { client, timezone, admin, adminRole = "developer", url, signIn } = asked;
  if (
    timezone === undefined ||
    admin === undefined ||
    signIn === undefined ||
    snowflake === undefined
  ) {
    throw new Error(
      `${client} isn't set up on this machine. Its first run needs --timezone, --admin, --sign-in and --snowflake.`,
    );
  }
  await refuseTaken(machine, client);
  const offset = await offsetFor(machine, asked.offset);
  const address = url ?? `https://${await tailscaleName(machine)}:${String(tailscalePort(offset))}`;
  return {
    ...{ client, timezone, admin, adminRole, offset },
    url: address,
    tailscale: url === undefined,
    snowflake: snowflake.names,
  };
}

/** What an earlier run settled. A later one may leave each out, or repeat it. */
const KEPT = ["timezone", "admin", "adminRole", "offset", "url"] as const;

/** The choices of an earlier run, which this one must agree with, or new ones. */
async function choicesFor(
  machine: Machine,
  asked: Asked,
  given: Snowflake | undefined,
): Promise<Choices> {
  const { registry } = placesOf(asked.client);
  if (!machine.exists(registry)) {
    return newChoices(machine, asked, given);
  }
  const saved = await readSaved(machine, registry);
  const { snowflake } = saved;
  if (snowflake === undefined) {
    throw new Error(
      `${asked.client} was set up with its data in DuckLake, which this release doesn't support. Keep it on the release it has, or set up a new client on Snowflake and load its history again.`,
    );
  }
  if (
    KEPT.some((name) => asked[name] !== undefined && asked[name] !== saved[name]) ||
    (given !== undefined && !isDeepStrictEqual(given.names, snowflake))
  ) {
    throw new Error(
      `${asked.client} was already set up with other choices, in ${registry}. Setup carries on an earlier run and doesn't change one.`,
    );
  }
  return { ...saved, snowflake };
}

/** This run's choices. A tunnel can't serve a client only the Tailscale network reaches. */
async function settled(
  machine: Machine,
  asked: Asked,
  snowflake: Snowflake | undefined,
): Promise<Choices> {
  const choices = await choicesFor(machine, asked, snowflake);
  if (asked.tunnel !== undefined && choices.tailscale) {
    throw new Error("--tunnel serves a public address. Give --url on a client's first run too.");
  }
  return choices;
}

async function makeSandbox(machine: Machine, step: (text: string) => void): Promise<void> {
  if (machine.exists(SANDBOX_SOCKET)) {
    return;
  }
  step("Docker for code runs");
  for (const { path, text, mode } of SANDBOX_FILES) {
    await machine.write(path, text, mode);
  }
  await machine.run("systemctl", ["daemon-reload"]);
  await machine.run("systemctl", ["enable", "--now", SANDBOX_SERVICE]);
}

/** Makes the account, its folders, and lets its services run while nobody is signed in. */
async function makeAccount(machine: Machine, client: string): Promise<Account> {
  const { home, connectors, repo, checkout, userUnits } = placesOf(client);
  const find = async () => machine.run("id", ["-u", client]);
  const uid = await find().catch(async () => {
    await machine.run("useradd", [
      ...["--create-home", "--home-dir", home, "--shell", "/bin/bash", "--user-group", client],
    ]);
    return find();
  });
  await machine.run("install", ["-d", "-m", "0700", "-o", client, "-g", client, home]);
  const account = accountOf(machine, client, Number(uid));
  const folders = [connectors, dirname(checkout), dirname(repo), userUnits];
  await account.run(home, 'umask 077; mkdir -p -- "$@"', folders);
  await machine.run("loginctl", ["enable-linger", client]);
  return account;
}

/** Gives the client its own checkout, and moves it to the commit this command runs from. */
async function makeCheckout(
  machine: Machine,
  { client, account, commit }: { client: string; account: Account; commit: string },
): Promise<void> {
  const { checkout } = placesOf(client);
  if (!machine.exists(checkout)) {
    const clone =
      'rm -rf "$1.new"; git clone --quiet --no-checkout "$2" "$1.new"; mv "$1.new" "$1"';
    await account.run(dirname(checkout), clone, [checkout, ORIGIN]);
  }
  const move = 'git fetch --quiet --no-tags origin "$1"; git checkout --quiet --detach "$1"';
  await account.run(checkout, move, [commit]);
  await account.run(`${checkout}/dipper`, "pnpm install --frozen-lockfile", [], { show: true });
}

/** Where a checkout keeps the library whose release command builds a client's images. */
export const connectorsIn = (checkout: string): string => `${checkout}/connectors`;

/** The tag of a version a client pins. `nightly` has one of its own, which moves. */
const tagOf = (prefix: "" | "connectors-", version: string): string =>
  version === "nightly" ? `${prefix}nightly` : `${prefix}v${version}`;

/** Fetches a tag once. A client on nightly stays at the build it has until something updates it. */
const fetchTag = async (account: Account, checkout: string, tag: string): Promise<string> =>
  account.run(
    checkout,
    'git rev-parse --quiet --verify "refs/tags/$1" >/dev/null || git fetch --quiet --no-tags origin "refs/tags/$1:refs/tags/$1"',
    [tag],
  );

/** The value a settings file gives a name. */
function valueOf(text: string, name: string): string {
  const value = new RegExp(`^${name}=(.+)$`, "mu").exec(text)?.[1];
  if (value === undefined) {
    throw new Error(`The client's repo gives no ${name}.`);
  }
  return value;
}

/** Makes the client's repo and .env, and gives the versions the repo pins. */
async function makeRepo(
  machine: Machine,
  choices: Choices,
  account: Account,
): Promise<{ dipper: string; connectors: string }> {
  const { client, timezone, admin, adminRole, offset } = choices;
  const { repo, checkout, webService } = placesOf(client);
  if (!machine.exists(repo)) {
    const release = (await account.read(`${checkout}/dipper/VERSION`)).trim();
    await fetchTag(account, checkout, `v${release}`);
    // Made elsewhere and moved in whole, so a run that stops half way leaves nothing in the way.
    const folder = `${dirname(repo)}/.new/${client}`;
    await account.run(dirname(repo), 'rm -rf -- "$1"', [folder]);
    await account.run(
      `${checkout}/dipper`,
      'pnpm client:new "$1" --warehouse snowflake --timezone "$2" --admin "$3" --admin-role "$4" --offset "$5"',
      [folder, timezone, admin, adminRole, String(offset)],
      { show: true },
    );
    await account.run(dirname(repo), 'mv -T -- "$1" "$2"', [folder, repo]);
  }
  const pins = await account.read(`${repo}/dipper.env`);
  if (!pins.includes("\nDIPPER_WEB_SERVICE=")) {
    const text = `${pins}\n# The systemd --user service that runs the live web app.\nDIPPER_WEB_SERVICE=${webService}\n`;
    await account.write(`${repo}/dipper.env`, text, 0o644);
  }
  await account.run(
    repo,
    'git diff --quiet HEAD -- dipper.env || git -c user.name=Dipper -c user.email="$1" commit --quiet --message "Run the web app as a service" -- dipper.env',
    [admin],
  );
  if (!machine.exists(`${repo}/.env`)) {
    const text = clientEnv(await account.read(`${repo}/.env.example`), choices);
    await account.write(`${repo}/.env`, `${text}\n`, 0o600);
  }
  return {
    dipper: valueOf(pins, "DIPPER_VERSION"),
    connectors: valueOf(await account.read(`${repo}/toolkit.env`), "TOOLKIT_VERSION"),
  };
}

async function writeFiles(
  machine: Machine,
  choices: Choices,
  { account, admins }: { readonly account: Account; readonly admins: readonly number[] },
): Promise<void> {
  const { uid } = account;
  await writeAll(filesOf(choices, uid, [0, ...admins, uid]), machine, account);
}

async function writeAll(
  files: readonly HostFile[],
  machine: Machine,
  account: Account,
): Promise<void> {
  for (const { path, text, mode, own } of files) {
    if (own === true) {
      await account.run("/", 'mkdir -p -- "$1"', [dirname(path)]);
      await account.write(path, text, mode);
    } else {
      await machine.write(path, text, mode);
    }
  }
}

/** Makes each backup end with a copy off this machine. */
async function copyOffsite(machine: Machine, client: string): Promise<void> {
  await machine.write(placesOf(client).offsite, offsiteScript(client), 0o700);
  const dropIn = `/etc/systemd/system/${client}-backup.service.d/offsite.conf`;
  await machine.write(dropIn, offsiteUnit(client), 0o644);
}

async function startTunnel(machine: Machine, client: string): Promise<void> {
  await machine.run("systemctl", ["enable", `${client}-tunnel.service`]);
  // A restart, so a later run's new token takes effect.
  await machine.run("systemctl", ["restart", `${client}-tunnel.service`]);
}

/** Turns on the services that start with the machine, and lets the web app reach the sandbox. */
async function turnOn(machine: Machine, client: string, account: Account): Promise<void> {
  const { home, webService } = placesOf(client);
  await machine.run("systemctl", ["daemon-reload"]);
  await machine.run("systemctl", ["enable", ...servicesOf(client)]);
  // A restart, so a later run's changes take effect.
  await machine.run("systemctl", ["restart", ...servicesOf(client)]);
  await machine.run("setfacl", ["-m", `u:${client}:rw`, SANDBOX_SOCKET]);
  await machine.run("systemctl", ["start", `user@${String(account.uid)}.service`]);
  await account.run(home, 'systemctl --user daemon-reload; systemctl --user enable "$1"', [
    webService,
  ]);
}

async function start(machine: Machine, choices: Choices): Promise<void> {
  const { client, offset, tailscale } = choices;
  const { restartService } = placesOf(client);
  await machine.run("systemctl", ["start", restartService]).catch(async () => {
    const log = await machine.run("journalctl", ["-u", restartService, "-n", "20", "-o", "cat"]);
    throw new Error(`The first start failed. The end of its log:\n${log}`);
  });
  if (tailscale) {
    const from = `--https=${String(tailscalePort(offset))}`;
    const to = `http://127.0.0.1:${String(portsAt(offset).web)}`;
    await machine.run("tailscale", ["serve", "--bg", from, to]);
  }
}

/** Runs `host doctor` as the client's account, with the Docker access its look at containers needs. */
export async function runDoctor(account: Account, client: string): Promise<void> {
  const { checkout, repo } = placesOf(client);
  const doctor = 'node scripts/doctor/main.ts "$1"';
  await account.run(`${checkout}/dipper`, doctor, [repo], { group: "docker", show: true });
}

const summary = (
  { client, offset, url, tailscale, snowflake }: Choices,
  tunneled: boolean,
): string =>
  `  Account   ${client}, in ${placesOf(client).home}
  Ports     ${Object.entries(portsAt(offset))
    .map(([name, port]) => `${name} ${String(port)}`)
    .join(", ")}
  Address   ${url}${tailscale ? " (this machine's Tailscale)" : tunneled ? " (Cloudflare Tunnel)" : " (your own proxy)"}
  Warehouse Snowflake, database ${snowflake.database} in ${snowflake.account}`;

/** What only a person can do, for what this client has. */
function next(
  { client, offset, url, tailscale }: Choices,
  { copied, tunneled }: { readonly copied: boolean; readonly tunneled: boolean },
): string {
  const web = `http://127.0.0.1:${String(portsAt(offset).web)}`;
  const steps = [
    `For Google sign-in, add this redirect URI to the OAuth client:\n     ${url}/api/auth/callback/google`,
    ...(tunneled ? [`In Cloudflare, route the tunnel's ${url} to ${web}.`] : []),
    ...(tailscale || tunneled ? [] : [`Point your proxy for ${url} at ${web}.`]),
    "Sign in, and add an AI key in Settings and the sources in chat.",
    ...(copied
      ? []
      : [
          "Without --copy-to, the nightly backup stays on this machine and leaves out\n     the client's repo and its passwords. Run setup again with it to send a copy elsewhere.",
        ]),
  ];
  const list = steps.map((text, index) => `  ${String(index + 1)}. ${text}`).join("\n");
  return `\n${client} is running at ${url}. What is left:\n${list}`;
}

/** The lines of the private files this run was given. */
export interface Secrets extends Given {
  readonly copyTo?: readonly string[] | undefined;
  readonly tunnel?: readonly string[] | undefined;
}

/** Sets the client up, or with --dry-run says what it would do. */
export async function setUp(
  machine: Machine,
  asked: Asked,
  { signIn, snowflake, copyTo, tunnel }: Secrets,
  { commit, admins }: Context,
): Promise<void> {
  const gaps = await missing(machine, asked);
  if (gaps.length > 0) {
    throw new Error(`This machine needs a few things first:\n  - ${gaps.join("\n  - ")}`);
  }
  const choices = await settled(machine, asked, snowflake);
  const { client } = choices;
  const { registry, checkout } = placesOf(client);
  const tunneled = tunnel !== undefined || machine.exists(credentialPath(client, "tunnel"));
  machine.say(`Setting up ${client}:\n${summary(choices, tunneled)}`);
  if (asked.dryRun) {
    machine.say("\nThis was a dry run. Nothing changed.");
    return;
  }
  const step = (text: string) => {
    machine.say(`\n== ${text}`);
  };
  // First, so a run that stops half way is known to be setup's own.
  await machine.write(registry, `${JSON.stringify(choices, null, 2)}\n`, 0o600);
  await makeSandbox(machine, step);
  step("Account and folders");
  const account = await makeAccount(machine, client);
  step("Dipper's checkout");
  await makeCheckout(machine, { client, account, commit });
  step("The client's repo");
  const pins = await makeRepo(machine, choices, account);
  // The repo may pin an earlier release than this one, as a restored or moved client's does.
  await fetchTag(account, checkout, tagOf("", pins.dipper));
  step(`Dipper Connectors ${pins.connectors}'s images`);
  const tag = tagOf("connectors-", pins.connectors);
  await fetchTag(account, checkout, tag);
  const build = './scripts/platform local release "$1"';
  await account.run(connectorsIn(checkout), build, [tag], { group: "docker", show: true });
  step("Credentials");
  await makePasswords(machine, choices, { signIn, snowflake });
  await makeSourceKey(machine, client, account);
  await makeResultsFolder(client, account);
  const copied = await keepGiven(machine, { client, secret: "offsite" }, copyTo);
  await keepGiven(machine, { client, secret: "tunnel" }, tunnel);
  step("Services");
  await writeFiles(machine, choices, { account, admins });
  if (copied) {
    await copyOffsite(machine, client);
  }
  if (tunneled) {
    await writeAll(tunnelFiles(client), machine, account);
  }
  await turnOn(machine, client, account);
  step(`First start, which takes several minutes (journalctl -fu ${client}-restart)`);
  await start(machine, choices);
  // Last, so nobody arrives at an app that isn't there yet.
  if (tunneled) {
    await startTunnel(machine, client);
  }
  step("Checking that everything works");
  await runDoctor(account, client);
  machine.say(next(choices, { copied, tunneled }));
}
