// What `dipper host doctor` asks a client's web app: whether it answers, and which parts of hosting
// a client are still to do. It reads the settings the running app was started with, since the files
// they came from can have changed since, and prints none of a secret's.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import Type, { type TSchema } from "typebox";
import { Value } from "typebox/value";
import { missing, ok, problem, type Finding } from "./finding.ts";
import type { Run } from "./machine.ts";

type Settings = ReadonlyMap<string, string>;

/** Where client:restart serves a client whose web app is no service. */
const LOCAL_URL = "http://127.0.0.1:5173";

/** The value a client's dipper.env gives a name. */
async function pinned(dir: string, name: string): Promise<string | undefined> {
  const text = await readFile(join(dir, "dipper.env"), "utf8").catch(() => "");
  return new RegExp(`^${name}=["']?([^"'\\s]*)`, "mu").exec(text)?.[1];
}

/**
 * The settings the web app's systemd service runs with. No settings when it is no service, and
 * undefined when the service isn't running.
 */
async function settingsOf(run: Run, dir: string): Promise<Settings | undefined> {
  const service = await pinned(dir, "DIPPER_WEB_SERVICE");
  if (service === undefined || service === "") {
    return new Map();
  }
  const show = ["--user", "show", "--property", "MainPID", "--value", service];
  const pid = await run("systemctl", ...show).catch(() => "");
  if (!/^[1-9]\d*$/u.test(pid)) {
    return undefined;
  }
  const environment = await readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");
  return new Map(
    environment.split("\0").map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1)];
    }),
  );
}

const get = async (run: Run, base: string, path: string): Promise<string> =>
  run("curl", "--fail", "--silent", "--max-time", "10", new URL(path, base).href);

async function read<T extends TSchema>(run: Run, base: string, path: string, schema: T) {
  const reply: unknown = JSON.parse(await get(run, base, path));
  return Value.Parse(schema, reply);
}

const Session = Type.Object({ methods: Type.Array(Type.String()) });

async function signIn(run: Run, url: string): Promise<Finding> {
  const { methods } = await read(run, url, "/api/session", Session);
  return methods.length > 0
    ? ok(`People sign in with ${methods.join(" and ")}.`)
    : missing("Nobody can sign in: the web app has no Google or email settings.");
}

const Chat = Type.Object({ result: Type.Object({ available: Type.Boolean() }) });

async function chat(run: Run, url: string): Promise<Finding> {
  const { result } = await read(run, url, "/api/chat", Chat);
  return result.available
    ? ok("Chat has an AI model.")
    : missing("Chat is off. An admin enters an AI key in Settings → AI and API keys.");
}

/** Whether the address people use reaches this app, and not another or none. */
async function address(run: Run, url: string, settings: Settings): Promise<Finding> {
  const open = settings.get("DIPPER_PUBLIC_URL");
  if (open === undefined || open === "") {
    return missing("Only this machine can open the app: DIPPER_PUBLIC_URL isn't set.");
  }
  const here = await get(run, url, "/version");
  const there = await get(run, open, "/version").catch(() => undefined);
  return there === here
    ? ok(`${open} reaches this app.`)
    : missing(`${open} doesn't reach this app. Check its DNS record, and the tunnel or proxy.`);
}

/** Runs a program that does nothing as Dipper runs code: the image and runtime must both be there. */
async function codeRuns(run: Run, settings: Settings): Promise<Finding> {
  const runtime = settings.get("DIPPER_SANDBOX_RUNTIME");
  const image = settings.get("DIPPER_SANDBOX_IMAGE");
  if (runtime === undefined || runtime === "" || image === undefined) {
    return missing("Code runs and functions are off: DIPPER_SANDBOX_RUNTIME isn't set.");
  }
  const socket = settings.get("DOCKER_HOST");
  const daemon = socket === undefined ? [] : ["--host", socket];
  const start = ["run", "--rm", "--pull=never", "--network=none", `--runtime=${runtime}`];
  return run("docker", ...daemon, ...start, "--entrypoint=true", image).then(
    () => ok("Code runs work."),
    () =>
      problem(
        `Code can't run: ${image} doesn't start under ${runtime}${socket === undefined ? "" : ` at ${socket}`}. Restart the client to put the image there.`,
      ),
  );
}

/** Starts and closes the browser this release draws screenshots and PDFs with. */
async function browser(run: Run, settings: Settings): Promise<Finding> {
  // client:restart gives the release's folder and its sandbox image the same version.
  const version = settings.get("DIPPER_SANDBOX_IMAGE")?.split(":").at(-1) ?? "";
  const release = join(homedir(), ".dipper/releases", version, "dipper");
  const start = "require(process.argv[1]).chromium.launch().then((browser) => browser.close())";
  return run("node", "-e", start, join(release, "packages/core/node_modules/playwright")).then(
    () => ok("Screenshots and PDFs work."),
    () =>
      problem(
        `Screenshots and PDFs fail: their browser doesn't start. In ${release}, run pnpm --filter @dipper/core exec playwright install chromium-headless-shell. If it still fails, run sudo pnpm --filter @dipper/core exec playwright install-deps chromium-headless-shell.`,
      ),
  );
}

/** What is well with the web app, and what is still to do for the people who use it. */
export async function webFindings(
  run: Run,
  dir: string,
  settingsNow: typeof settingsOf = settingsOf,
): Promise<readonly Finding[]> {
  const settings = await settingsNow(run, dir);
  if (settings === undefined) {
    return [problem("The web app's service isn't running. journalctl --user says why.")];
  }
  const url = settings.get("DIPPER_WEB_URL") ?? LOCAL_URL;
  const answered = await get(run, url, "/healthz").then(
    () => true,
    () => false,
  );
  if (!answered) {
    return [problem(`No web app answers at ${url}.`)];
  }
  const checks = [chat(run, url)];
  // A web app that is no service is one person's own, on this machine alone.
  if (settings.size > 0) {
    checks.push(signIn(run, url), address(run, url, settings));
    checks.push(codeRuns(run, settings), browser(run, settings));
  }
  const unread = () => problem(`The web app at ${url} gave an answer the doctor can't read.`);
  return [
    ok(`The web app answers at ${url}.`),
    ...(await Promise.all(checks.map(async (check) => check.catch(unread)))),
  ];
}
