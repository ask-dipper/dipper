// The steps of `dipper host setup`, in order. Each looks for what it would make and leaves it alone
// when it is there, so running the command again carries on where it stopped.
import { dirname } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { accountOf, type Account } from "./account.ts";
import type { Asked } from "./choices.ts";
import {
  clientEnv,
  filesOf,
  freeOffset,
  placesOf,
  portsAt,
  REGISTRY,
  SANDBOX_SOCKET,
  servicesOf,
  tailscalePort,
  type Choices,
} from "./layout.ts";
import type { Machine } from "./machine.ts";
import { makePasswords, makeSourceKey } from "./secrets.ts";

const ORIGIN = "https://github.com/ask-dipper/dipper.git";
const TOOLS =
  "docker git node pnpm uv jq lsof curl python3 flock nft setfacl systemctl systemd-creds systemd-run runuser";

export interface Context {
  /** The commit of Dipper this command runs from, which the client's checkout starts at. */
  readonly commit: string;
  /** The accounts that may reach the client's local ports, beside root and its own. */
  readonly admins: readonly number[];
}

/** Everything the machine is missing, so it can all be fixed at once. */
async function missing(machine: Machine, asked: Asked): Promise<readonly string[]> {
  const tools = asked.url === undefined ? `${TOOLS} tailscale` : TOOLS;
  const found = await Promise.all(
    tools.split(" ").map(async (tool) =>
      machine.run("which", [tool]).then(
        () => undefined,
        () => `${tool} isn't installed.`,
      ),
    ),
  );
  const sandbox = machine.exists(SANDBOX_SOCKET)
    ? undefined
    : `No sandbox Docker daemon answers at ${SANDBOX_SOCKET}. Code runs need one of their own (docs/new-client.md#isolate-code-runs).`;
  return [...found, sandbox].filter((each) => each !== undefined);
}

const Saved = Type.Object({
  client: Type.String(),
  timezone: Type.String(),
  admin: Type.String(),
  adminRole: Type.String(),
  offset: Type.Number(),
  url: Type.String(),
  tailscale: Type.Boolean(),
});

const readSaved = async (machine: Machine, path: string): Promise<Choices> =>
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

/** The ports something on this machine listens on. */
async function busyPorts(machine: Machine): Promise<ReadonlySet<number>> {
  const listeners = await machine.run("ss", ["-Hltn"]);
  const ports = listeners.split("\n").map((line) => /:(\d+)$/u.exec(line.split(/\s+/u)[3] ?? ""));
  return new Set(ports.map((match) => Number(match?.[1])));
}

const Tailnet = Type.Object({ Self: Type.Object({ DNSName: Type.String() }) });

async function tailscaleName(machine: Machine): Promise<string> {
  const status: unknown = JSON.parse(await machine.run("tailscale", ["status", "--json"]));
  return Value.Parse(Tailnet, status).Self.DNSName.replace(/\.$/u, "");
}

async function newChoices(machine: Machine, asked: Asked): Promise<Choices> {
  const { client, timezone, admin, adminRole, url } = asked;
  const exists = await machine.run("id", ["-u", client]).then(
    () => true,
    () => false,
  );
  if (exists || machine.exists(placesOf(client).home)) {
    throw new Error(
      `This machine already has an account or folder named ${client} that setup didn't make.`,
    );
  }
  const busy = await busyPorts(machine);
  const taken = await takenOffsets(machine);
  const wanted = asked.offset;
  const clash =
    wanted !== undefined && Object.values(portsAt(wanted)).some((port) => busy.has(port));
  if (wanted !== undefined && (clash || taken.has(wanted))) {
    throw new Error(`Another program or client uses the ports of --offset ${String(wanted)}.`);
  }
  const offset = wanted ?? freeOffset(busy, taken);
  if (offset === undefined) {
    throw new Error("No port offset is free on this machine. Give one with --offset.");
  }
  const address = url ?? `https://${await tailscaleName(machine)}:${String(tailscalePort(offset))}`;
  return { client, timezone, admin, adminRole, offset, url: address, tailscale: url === undefined };
}

/** The choices of an earlier run, which this one must agree with, or new ones. */
async function choicesFor(machine: Machine, asked: Asked): Promise<Choices> {
  const { registry } = placesOf(asked.client);
  if (!machine.exists(registry)) {
    return newChoices(machine, asked);
  }
  const saved = await readSaved(machine, registry);
  const same =
    saved.timezone === asked.timezone &&
    saved.admin === asked.admin &&
    saved.adminRole === asked.adminRole &&
    (asked.offset ?? saved.offset) === saved.offset &&
    (asked.url ?? saved.url) === saved.url;
  if (!same) {
    throw new Error(
      `${asked.client} was already set up with other choices, in ${registry}. Setup carries on an earlier run and doesn't change one.`,
    );
  }
  return saved;
}

/** Makes the account, its folders, and lets its services run while nobody is signed in. */
async function makeAccount(machine: Machine, client: string): Promise<Account> {
  const { home, data, connectors, repo, checkout, userUnits } = placesOf(client);
  const find = async () => machine.run("id", ["-u", client]);
  const uid = await find().catch(async () => {
    await machine.run("useradd", [
      ...["--create-home", "--home-dir", home, "--shell", "/bin/bash", "--user-group", client],
    ]);
    return find();
  });
  const folders = [
    home,
    ...[`${home}/.dipper`, `${home}/.dipper/clients`, data, connectors],
    ...[dirname(checkout), dirname(repo)],
    ...[`${home}/.config`, `${home}/.config/systemd`, userUnits],
  ];
  await machine.run("install", ["-d", "-m", "0700", "-o", client, "-g", client, ...folders]);
  await machine.run("loginctl", ["enable-linger", client]);
  return accountOf(machine, client, Number(uid));
}

/** Gives the client its own checkout, at the commit this command runs from. */
async function makeCheckout(
  machine: Machine,
  { client, account, commit }: { client: string; account: Account; commit: string },
): Promise<void> {
  const { checkout } = placesOf(client);
  if (!machine.exists(checkout)) {
    const clone = [
      'rm -rf "$1.new"',
      'git clone --quiet --no-checkout "$2" "$1.new"',
      'git -C "$1.new" fetch --quiet origin "$3"',
      'git -C "$1.new" checkout --quiet --detach "$3"',
      'mv "$1.new" "$1"',
    ];
    await account.run(dirname(checkout), clone.join(" && "), [checkout, ORIGIN, commit]);
  }
  await account.run(`${checkout}/dipper`, "pnpm install --frozen-lockfile", [], { show: true });
}

const fetchTag = async (account: Account, checkout: string, tag: string): Promise<string> =>
  account.run(checkout, 'git fetch --quiet --no-tags origin "refs/tags/$1:refs/tags/$1"', [tag]);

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
  const { uid } = account;
  if (!machine.exists(`${repo}/client.yaml`)) {
    const release = (await machine.read(`${checkout}/dipper/VERSION`)).trim();
    await fetchTag(account, checkout, `v${release}`);
    await account.run(
      `${checkout}/dipper`,
      'pnpm client:new "$1" --warehouse ducklake --timezone "$2" --admin "$3" --admin-role "$4" --offset "$5"',
      [repo, timezone, admin, adminRole, String(offset)],
      { show: true },
    );
  }
  const pins = await machine.read(`${repo}/dipper.env`);
  if (!pins.includes("\nDIPPER_WEB_SERVICE=")) {
    const text = `${pins.trimEnd()}\n# The systemd --user service that runs the live web app.\nDIPPER_WEB_SERVICE=${webService}\n`;
    await machine.write(`${repo}/dipper.env`, text, { mode: 0o644, uid });
  }
  await account.run(
    repo,
    'git diff --quiet HEAD -- dipper.env || git -c user.name=Dipper -c user.email="$1" commit --quiet --message "Run the web app as a service" -- dipper.env',
    [admin],
  );
  if (!machine.exists(`${repo}/.env`)) {
    const text = clientEnv(await machine.read(`${repo}/.env.example`), choices);
    await machine.write(`${repo}/.env`, text, { mode: 0o600, uid });
  }
  return {
    dipper: valueOf(pins, "DIPPER_VERSION"),
    connectors: valueOf(await machine.read(`${repo}/toolkit.env`), "TOOLKIT_VERSION"),
  };
}

async function writeFiles(
  machine: Machine,
  choices: Choices,
  { uid, admins }: { readonly uid: number; readonly admins: readonly number[] },
): Promise<void> {
  for (const { path, text, mode, own } of filesOf(choices, uid, [0, ...admins, uid])) {
    await machine.write(path, text, own === true ? { mode, uid } : { mode });
  }
}

/** Turns on the services that start with the machine, and lets the web app reach the sandbox. */
async function turnOn(machine: Machine, client: string, account: Account): Promise<void> {
  const { home, webService } = placesOf(client);
  await machine.run("systemctl", ["daemon-reload"]);
  await machine.run("systemctl", ["enable", "--now", ...servicesOf(client)]);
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

const summary = ({ client, offset, url, tailscale }: Choices): string =>
  `  Account   ${client}, in ${placesOf(client).home}
  Ports     ${Object.entries(portsAt(offset))
    .map(([name, port]) => `${name} ${String(port)}`)
    .join(", ")}
  Address   ${url}${tailscale ? " (this machine's Tailscale)" : " (your own proxy)"}
  Warehouse DuckLake, on this machine's disk`;

const next = ({ client, offset, url, tailscale }: Choices): string => `
${client} is running at ${url}. What is left:
  1. For Google sign-in, add this redirect URI to the OAuth client:
     ${url}/api/auth/callback/google${
       tailscale
         ? ""
         : `\n  2. Point your proxy or tunnel for ${url} at http://127.0.0.1:${String(portsAt(offset).web)}.`
     }
  ${tailscale ? "2" : "3"}. Sign in, and add an AI key in Settings and the sources in chat.
  ${tailscale ? "3" : "4"}. Copy backups off this machine. Setup backs up chats, accounts and Dipper's data each night to\n     ${placesOf(client).home}/.dipper/backups/daily, and leaves out the lake and the source keys.`;

/** Sets the client up, or with --dry-run says what it would do. */
export async function setUp(
  machine: Machine,
  asked: Asked,
  signIn: readonly string[],
  { commit, admins }: Context,
): Promise<void> {
  const gaps = await missing(machine, asked);
  if (gaps.length > 0) {
    throw new Error(`This machine needs a few things first:\n  - ${gaps.join("\n  - ")}`);
  }
  const choices = await choicesFor(machine, asked);
  const { client } = choices;
  const { registry, checkout } = placesOf(client);
  machine.say(`Setting up ${client}:\n${summary(choices)}`);
  if (asked.dryRun) {
    machine.say("\nThis was a dry run. Nothing changed.");
    return;
  }
  const step = (text: string) => {
    machine.say(`\n== ${text}`);
  };
  // First, so a run that stops half way is known to be setup's own.
  await machine.write(registry, `${JSON.stringify(choices, null, 2)}\n`, { mode: 0o600 });
  step("Account and folders");
  const account = await makeAccount(machine, client);
  step("Dipper's checkout");
  await makeCheckout(machine, { client, account, commit });
  step("The client's repo");
  const pins = await makeRepo(machine, choices, account);
  step(`Dipper Connectors ${pins.connectors}'s images`);
  const tag = `connectors-v${pins.connectors}`;
  await fetchTag(account, checkout, tag);
  const build = './scripts/platform local release "$1"';
  await account.run(`${checkout}/connectors`, build, [tag], { docker: true, show: true });
  step("Credentials");
  await makePasswords(machine, choices, signIn);
  const image = `analytics-ingestion:${pins.connectors}`;
  await makeSourceKey(machine, client, { uid: account.uid, image });
  step("Services");
  await writeFiles(machine, choices, { uid: account.uid, admins });
  await turnOn(machine, client, account);
  step(`First start, which takes several minutes (journalctl -fu ${client}-restart)`);
  await start(machine, choices);
  step("The browser that takes screenshots");
  const core = `${placesOf(client).home}/.dipper/releases/${pins.dipper}/dipper/packages/core`;
  await account.run(core, "node_modules/.bin/playwright install chromium-headless-shell");
  step("Checking that everything works");
  const doctor = 'node scripts/doctor/main.ts "$1"';
  const words = [placesOf(client).repo];
  await account.run(`${checkout}/dipper`, doctor, words, { docker: true, show: true });
  machine.say(next(choices));
}
