// What `dipper host doctor` reads from the machine itself: containers, the disk, and the
// nightly backup.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { missing, ok, problem, type Finding } from "./finding.ts";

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

/** Whether the disk has room for the next update. */
export async function disk(run: Run): Promise<Finding> {
  const kilobytes = Number(lines(await run("df", "-Pk", homedir()))[1]?.split(/\s+/u)[3]);
  const free = Math.floor(kilobytes / 1024 / 1024);
  return free >= LEAST_FREE_GB
    ? ok(`The disk has ${String(free)} GB free.`)
    : problem(`The disk has ${String(free)} GB free. An update needs ${String(LEAST_FREE_GB)} GB.`);
}

/** What systemd says of a nightly job's timer and its last run. */
async function nightly(run: Run, job: string) {
  const names = ["LoadState", "ActiveState", "Result", "ExecMainExitTimestamp", "DropInPaths"];
  const show = async (unit: string): Promise<readonly string[]> =>
    lines(await run("systemctl", "show", `--property=${names.join(",")}`, unit).catch(() => ""));
  const [timer, service] = await Promise.all([show(`${job}.timer`), show(`${job}.service`)]);
  return { timer, service };
}

/** Whether the nightly update is there, and isn't stuck on a release a person has to read. */
export async function updates(run: Run, client: string): Promise<Finding> {
  const { timer, service } = await nightly(run, `${client}-update`);
  if (!timer.includes("ActiveState=active")) {
    return missing(`No ${client}-update.timer runs here. Update this client by hand.`);
  }
  // systemd calls a night with nothing new a result of its own.
  return service.some((line) => /^Result=(?:success|exec-condition)$/u.test(line))
    ? ok("The nightly update isn't waiting for anyone.")
    : problem(`The last update stopped. journalctl -u ${client}-update says what it needs.`);
}

/** Whether the backup `dipper host setup` turns on is there, and worked when it last ran. */
export async function backup(run: Run, client: string): Promise<Finding> {
  const { timer, service } = await nightly(run, `${client}-backup`);
  if (!timer.includes("ActiveState=active")) {
    return missing(`No ${client}-backup.timer runs here. Check that something else backs it up.`);
  }
  if (!service.includes("Result=success")) {
    return problem(`The last backup failed. journalctl -u ${client}-backup says why.`);
  }
  if (service.includes("ExecMainExitTimestamp=")) {
    return missing("No backup has run since this machine started. The next is tonight.");
  }
  return service.some((line) => line.startsWith("DropInPaths=") && line.includes("offsite.conf"))
    ? ok("The last backup worked, and has a copy off this machine.")
    : missing(
        "Backups stay on this machine's disk. Run host setup with --copy-to to send them off it.",
      );
}
