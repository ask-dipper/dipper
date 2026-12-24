// `dipper host <verb>`: what whoever runs a client's machine does there, as one list. Each verb
// starts the script `pnpm` also runs, in this checkout, and passes the rest of the line through
// unread. None is a workspace command: they need this machine, and no person in access.yaml.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { clientsFolder } from "@dipper/core";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** A program to start on this machine, and the folder it starts in. */
export interface HostRun {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

export interface HostIo {
  /** The environment DIPPER_CLIENTS_DIR comes from. Left out, the process's. */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** Starts the program on this terminal and gives its exit code. Left out, it really does. */
  readonly start?: ((run: HostRun) => Promise<number>) | undefined;
}

interface Verb {
  readonly usage: string;
  readonly about: string;
  readonly run: readonly [program: string, ...args: string[]];
  /** Whether the script acts on the client DIPPER_CLIENT_DIR names, so --client may name it. */
  readonly picksClient?: true;
  /** Whether the script ignores what it is given, so a mistyped option must not start it. */
  readonly takesNothing?: true;
}

const VERBS: ReadonlyMap<string, Verb> = new Map<string, Verb>([
  [
    "new",
    {
      usage: "new <folder> --warehouse <warehouse> --timezone <zone> --admin <email> --offset <n>",
      about: "Make a new client's repo.",
      run: ["node", "scripts/client-new.ts"],
    },
  ],
  [
    "restart",
    {
      usage: "restart <client> [--nightly-commit <full SHA>]",
      about: "Restart a client's Dipper Connectors, stack, and web app at the releases it pins.",
      run: ["stack/restart.sh"],
    },
  ],
  [
    "stack",
    {
      usage: "stack [--client <client>]",
      about: "Start the local stack.",
      run: ["stack/client.sh", "stack/up.sh"],
      picksClient: true,
      takesNothing: true,
    },
  ],
  [
    "web",
    {
      usage: "web [--built] [--chat] [<client>]",
      about: "Start the web app over a running stack.",
      run: ["stack/web.sh"],
    },
  ],
  [
    "tunnel",
    {
      usage: "tunnel [--client <client>]",
      about: "Serve the web app on the internet through Tailscale Funnel while this runs.",
      run: ["scripts/tunnel.sh"],
      picksClient: true,
    },
  ],
  [
    "backup",
    {
      usage: "backup [--client <client>] [--to <folder>]",
      about:
        "Copy the stack's database and Dipper's data folder into a private folder, with the steps to restore them.",
      run: ["stack/client.sh", "bash", "stack/backup.sh"],
      picksClient: true,
    },
  ],
  [
    "lake-reader",
    {
      usage:
        "lake-reader --client <client> bucket <s3 prefix> <reader settings file> | disk <volume>",
      about:
        "During a lake cutover, point the client's Cube at the lake's new root. For disk, check the volume against the catalog first.",
      run: ["stack/lake-reader.sh"],
      picksClient: true,
    },
  ],
  [
    "support",
    {
      usage: "support <workspace address> --as <email>",
      about: "Open a developer window on a client's workspace, on macOS.",
      run: ["node", "scripts/support.ts"],
    },
  ],
  [
    "thread",
    {
      usage: "thread <id> [--client <name>] [--ssh <host> --data-dir <path>] [--full]",
      about: "Print a chat conversation from a stack on this machine or over SSH.",
      run: ["node", "scripts/thread/main.ts"],
    },
  ],
  [
    "feedback-setup",
    {
      usage: "feedback-setup",
      about: "Set up where feedback.report files its issues.",
      run: ["bash", "scripts/feedback-setup.sh"],
    },
  ],
]);

const CHECK = {
  usage: "check <client>",
  about: "Run a client repo's own ./check, which builds nothing live.",
};

const LINES = [...VERBS.values(), CHECK].map(({ usage, about }) => `  ${usage}\n    ${about}`);

export const HOST_HELP = `Usage: dipper host <verb> [...]

Runs this machine's operator scripts from this checkout of Dipper. <client> is a client's folder, or its name in the clients/ folder beside this checkout, or in DIPPER_CLIENTS_DIR. A relative path starts at the checkout.

${LINES.join("\n")}

Moving a lake has host steps: lake.move.start copies and verifies it, then docs/new-client.md says when to run lake-reader during the cutover.`;

/** The client's folder, as stack/web.sh finds it: `clients` holds the ones given by name. */
function clientDir(client: string, clients: string): { dir: string } | { error: string } {
  const named = resolve(ROOT, client);
  const beside = join(clients, client);
  const dir = [named, ...(basename(client) === client ? [beside] : [])].find((each) =>
    existsSync(each),
  );
  return dir === undefined
    ? { error: `${client} is not a client folder, and there is no ${beside}.` }
    : { dir };
}

/**
 * The script with its settings. `pnpm dipper` sets DIPPER_WEB_URL for commands, and a setting in
 * the environment wins over a client's .env, so the script never sees it.
 */
const scriptRun = (run: readonly string[], settings: readonly string[] = []): HostRun => ({
  program: "env",
  args: ["-u", "DIPPER_WEB_URL", ...settings, ...run],
  cwd: ROOT,
});

function checkRun(args: readonly string[], clients: string): HostRun | { readonly error: string } {
  const [client] = args;
  if (client === undefined || args.length > 1) {
    return { error: `Usage: dipper host ${CHECK.usage}` };
  }
  const found = clientDir(client, clients);
  return "error" in found ? found : { ...scriptRun(["./check"]), cwd: found.dir };
}

function verbRun(
  verb: Verb,
  args: readonly string[],
  clients: string,
): HostRun | { readonly error: string } {
  const named = verb.picksClient === true && args[0] === "--client";
  const client = named ? args[1] : undefined;
  const rest = named ? args.slice(2) : args;
  if ((named && client === undefined) || (verb.takesNothing === true && rest.length > 0)) {
    return { error: `Usage: dipper host ${verb.usage}` };
  }
  if (client === undefined) {
    return scriptRun([...verb.run, ...rest]);
  }
  const found = clientDir(client, clients);
  return "error" in found
    ? found
    : scriptRun([...verb.run, ...rest], [`DIPPER_CLIENT_DIR=${found.dir}`]);
}

/**
 * Starts the program on this terminal and waits for it. A script such as the tunnel's cleans up on
 * Ctrl-C, which reaches both, so this process outlives it.
 */
async function startHere({ program, args, cwd }: HostRun): Promise<number> {
  const child = spawn(program, args, { cwd, stdio: "inherit" });
  const wait = () => undefined;
  const stop = () => child.kill("SIGTERM");
  process.on("SIGINT", wait);
  process.on("SIGTERM", stop);
  try {
    return await new Promise((done, failed) => {
      child.once("error", failed);
      child.once("close", (code) => {
        done(code ?? 1);
      });
    });
  } finally {
    process.off("SIGINT", wait);
    process.off("SIGTERM", stop);
  }
}

const asksHelp = (arg: string | undefined) => arg === "--help" || arg === "-h";

/** Starts the run, or says why it can't. */
async function startOr(
  run: HostRun | { readonly error: string },
  start: NonNullable<HostIo["start"]>,
  err: HostIo["err"],
): Promise<number> {
  if ("error" in run) {
    err(`dipper: ${run.error}`);
    return 2;
  }
  return start(run);
}

/** Runs one verb, and returns the script's own exit code. */
export async function host(
  [name, ...args]: readonly string[],
  { env, out, err, start = startHere }: HostIo,
): Promise<number> {
  if (name === undefined || name === "help" || asksHelp(name)) {
    out(HOST_HELP);
    return 0;
  }
  const verb = VERBS.get(name);
  if (verb === undefined && name !== "check") {
    err(`dipper: There is no host verb named ${name}.\n\n${HOST_HELP}`);
    return 2;
  }
  // Most scripts read --help as nothing, or as a client, and would start.
  if (asksHelp(args[0])) {
    const { usage, about } = verb ?? CHECK;
    out(`Usage: dipper host ${usage}\n\n${about}`);
    return 0;
  }
  // The repo holds this product's folder, and clients/ is beside the repo.
  const clients = resolve(ROOT, clientsFolder("../../clients", env));
  const run = verb === undefined ? checkRun(args, clients) : verbRun(verb, args, clients);
  return startOr(run, start, err);
}
