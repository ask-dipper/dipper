// What `dipper host doctor` reads from the machine itself: containers, the web app, and the disk.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { ok, problem, type Finding } from "./finding.ts";

/** Runs a program and gives what it prints. Rejects when it fails. */
export type Run = (program: string, ...args: readonly string[]) => Promise<string>;

export const runHere: Run = async (program, ...args) =>
  (await promisify(execFile)(program, args, { timeout: 30_000 })).stdout.trim();

const LEAST_FREE_GB = 10;

/** Services that do one job and leave. Any other that has exited is down, even with code 0. */
const ONE_SHOT = new Set(["permissions"]);

const lines = (text: string): readonly string[] => text.split("\n").filter((line) => line !== "");

const ofProject = (project: string): readonly string[] => [
  "--filter",
  `label=com.docker.compose.project=${project}`,
];

/** Whether every container of a Compose project runs, and is healthy where it says. */
export async function containers(run: Run, project: string, what: string): Promise<Finding> {
  const format = '{{.Label "com.docker.compose.service"}}\t{{.State}}\t{{.Status}}';
  const all = lines(await run("docker", "ps", "-a", ...ofProject(project), "--format", format));
  if (all.length === 0) {
    return problem(`${what} isn't running: there are no ${project} containers.`);
  }
  const down = all
    .map((line) => line.split("\t"))
    .filter(([service = "", state, status = ""]) =>
      state === "running"
        ? /unhealthy|starting/u.test(status)
        : !(ONE_SHOT.has(service) && status.startsWith("Exited (0)")),
    )
    .map(([service = "", , status = ""]) => `${service} (${status})`);
  return down.length === 0
    ? ok(`Every service of ${what} is running.`)
    : problem(`${what} has services that aren't well: ${down.join(", ")}.`);
}

/** The address of a client's Dagster on this machine, or undefined when it isn't published. */
export async function dagsterUrl(run: Run, project: string): Promise<string | undefined> {
  const service = ["--filter", "label=com.docker.compose.service=webserver"];
  const [id] = lines(await run("docker", "ps", "-q", ...ofProject(project), ...service));
  if (id === undefined) {
    return undefined;
  }
  const [address] = lines(await run("docker", "port", id, "3000/tcp").catch(() => ""));
  return address === undefined ? undefined : `http://${address}`;
}

/** The value a client's dipper.env gives a name. */
async function pinned(dir: string, name: string): Promise<string | undefined> {
  const text = await readFile(join(dir, "dipper.env"), "utf8").catch(() => "");
  return new RegExp(`^${name}=["']?([^"'\\s]*)`, "mu").exec(text)?.[1];
}

/** Where the web app listens: its systemd service's address, or the one client:restart uses. */
async function webUrl(run: Run, dir: string): Promise<string | undefined> {
  const service = await pinned(dir, "DIPPER_WEB_SERVICE");
  if (service === undefined || service === "") {
    return "http://127.0.0.1:5173";
  }
  const show = ["--user", "show", "--property", "MainPID", "--value", service];
  const pid = await run("systemctl", ...show).catch(() => "");
  if (!/^[1-9]\d*$/u.test(pid)) {
    return undefined;
  }
  const environment = await readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");
  const url = environment.split("\0").find((each) => each.startsWith("DIPPER_WEB_URL="));
  return url?.slice("DIPPER_WEB_URL=".length) ?? "http://127.0.0.1:5173";
}

/** Whether the web app answers. */
export async function webApp(run: Run, dir: string): Promise<Finding> {
  const url = await webUrl(run, dir);
  if (url === undefined) {
    return problem("The web app's service isn't running. journalctl --user says why.");
  }
  const quiet = ["--fail", "--silent", "--output", "/dev/null", "--max-time", "10"];
  const answered = await run("curl", ...quiet, new URL("/healthz", url).href).then(
    () => true,
    () => false,
  );
  return answered ? ok(`The web app answers at ${url}.`) : problem(`No web app answers at ${url}.`);
}

/** Whether the disk has room for the next update. */
export async function disk(run: Run): Promise<Finding> {
  const kilobytes = Number(lines(await run("df", "-Pk", homedir()))[1]?.split(/\s+/u)[3]);
  const free = Math.floor(kilobytes / 1024 / 1024);
  return free >= LEAST_FREE_GB
    ? ok(`The disk has ${String(free)} GB free.`)
    : problem(`The disk has ${String(free)} GB free. An update needs ${String(LEAST_FREE_GB)} GB.`);
}
