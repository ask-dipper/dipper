// Writes what every process and container on this machine holds, once a second, until it is stopped:
//   sudo node scripts/memory/sampler.ts <out.jsonl>
// It names nothing in Dipper, so a new process or container shows up by itself. It runs as root,
// which reading another process's memory takes.
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";

/** One process or container at one moment, in bytes. */
export interface Row {
  readonly name: string;
  /** Anonymous and shared memory, which only an exit gives back. */
  readonly held: number;
  /** File cache, which the kernel drops when it needs room. */
  readonly file: number;
}

export interface Sample {
  readonly t: number;
  readonly rows: readonly Row[];
}

/** A process ends between one read and the next, and its files go with it. */
function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      return "";
    }
    throw error;
  }
}

const number = (text: string, pattern: RegExp): number => Number(pattern.exec(text)?.[1] ?? 0);

/** What a child of the server is, from the command it runs. */
export function processName(command: string, isServer: boolean): string {
  if (isServer) {
    return "web server";
  }
  const words = command.split("\0").filter((word) => word !== "" && !word.startsWith("-"));
  const names = words.slice(0, 2).map((word) => word.split("/").at(-1) ?? word);
  if (/chrome|headless.shell/u.test(names[0] ?? "")) {
    return "browser";
  }
  return names[0] === "node" ? names.join(" ") : (names[0] ?? "ended");
}

/** The web server and everything it started, by process ID. */
function serverTree(): Map<number, string> {
  const parents = new Map<number, number>();
  let server = 0;
  for (const name of readdirSync("/proc").filter((each) => /^\d+$/u.test(each))) {
    const pid = Number(name);
    parents.set(pid, number(read(`/proc/${name}/status`), /^PPid:\s+(\d+)/mu));
    if (/^\S*node\0.*packages\/server\/src\/main\.ts/u.test(read(`/proc/${name}/cmdline`))) {
      server = pid;
    }
  }
  const isUnder = (pid: number): boolean =>
    pid === server || (pid > 1 && isUnder(parents.get(pid) ?? 0));
  const found = [...parents.keys()].filter((pid) => server > 0 && isUnder(pid));
  return new Map(
    found.map((pid) => [pid, processName(read(`/proc/${String(pid)}/cmdline`), pid === server)]),
  );
}

/** PSS, so memory two processes share counts once. */
function processes(): Row[] {
  return [...serverTree()].flatMap(([pid, name]) => {
    const text = read(`/proc/${String(pid)}/smaps_rollup`);
    const kb = (field: string): number =>
      1024 * number(text, new RegExp(`^${field}:\\s+(\\d+)`, "mu"));
    const held = kb("Pss_Anon") + kb("Pss_Shmem");
    return text === "" ? [] : [{ name, held, file: kb("Pss_File") }];
  });
}

const named = new Map<string, string>();
const SERVICE = '{{with index .Config.Labels "com.docker.compose.service"}}{{.}}{{end}}';

/** A container's Compose service. Dipper's sandbox starts the ones that have none. */
function containerName(id: string): string {
  let name = named.get(id);
  if (name === undefined) {
    try {
      name = execFileSync("docker", ["inspect", "--format", SERVICE, id], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch (error) {
      // It ended first, as a short code run does.
      name = error instanceof Error ? "" : String(error);
    }
    named.set(id, name === "" ? "sandbox" : name);
  }
  return named.get(id) ?? "sandbox";
}

function containers(folder = "/sys/fs/cgroup", depth = 0): Row[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    const id = /[0-9a-f]{64}/u.exec(entry.name)?.[0];
    if (!entry.isDirectory() || (id === undefined && depth === 3)) {
      return [];
    }
    if (id === undefined) {
      return containers(path, depth + 1);
    }
    const stat = read(`${path}/memory.stat`);
    const bytes = (field: string): number => number(stat, new RegExp(`^${field} (\\d+)`, "mu"));
    const shared = bytes("shmem");
    return stat === ""
      ? []
      : [{ name: containerName(id), held: bytes("anon") + shared, file: bytes("file") - shared }];
  });
}

if (import.meta.main) {
  const out = process.argv[2] ?? "samples.jsonl";
  setInterval(() => {
    const sample: Sample = { t: Date.now(), rows: [...processes(), ...containers()] };
    appendFileSync(out, `${JSON.stringify(sample)}\n`);
  }, 1000);
}
