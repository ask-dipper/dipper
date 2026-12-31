// Samples memory from outside, as root, and writes one JSON line a tick:
//   node sampler.mjs <web pid file> <out.jsonl> [ms]
// Processes: PSS split into anonymous, shmem and file pages (smaps_rollup), so pages two processes
// share count once. Containers: cgroup v2 memory.current, memory.peak and memory.stat.
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const [pidFile, out, every = "1000"] = process.argv.slice(2);
const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};
const kb = (text, name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? 0) / 1024;

const names = new Map();
function nameOf(id) {
  if (!names.has(id)) {
    let name = "unknown";
    for (const host of ["unix:///var/run/docker.sock", "unix:///run/dipper-sandbox/docker.sock"]) {
      try {
        const got = execFileSync(
          "docker",
          ["--host", host, "inspect", "--format",
            '{{with index .Config.Labels "com.docker.compose.service"}}{{.}}{{else}}{{$.Name}}{{end}}', id],
          { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
        ).trim();
        if (got !== "") {
          name = got.replace(/^\//, "").replace(/^dipper-run-.*/, "sandbox");
          break;
        }
      } catch {}
    }
    names.set(id, name === "unknown" ? "sandbox" : name);
  }
  return names.get(id);
}

/** Every container's cgroup folder, wherever its runtime made it. */
function cgroups(dir = "/sys/fs/cgroup", depth = 0, found = new Map()) {
  let list = [];
  try {
    list = readdirSync(dir, { withFileTypes: true });
  } catch {}
  for (const entry of list) {
    if (!entry.isDirectory()) continue;
    const id = /([0-9a-f]{64})/.exec(entry.name)?.[1];
    if (id !== undefined) found.set(id, `${dir}/${entry.name}`);
    else if (depth < 3) cgroups(`${dir}/${entry.name}`, depth + 1, found);
  }
  return found;
}

function containers() {
  const all = {};
  for (const [id, dir] of cgroups()) {
    const stat = read(`${dir}/memory.stat`);
    const current = read(`${dir}/memory.current`);
    if (stat === undefined || current === undefined) continue;
    const of = (name) => Number(new RegExp(`^${name} (\\d+)`, "m").exec(stat)?.[1] ?? 0) / 1048576;
    const name = nameOf(id);
    const row = {
      n: 1,
      current: Number(current) / 1048576,
      peak: Number(read(`${dir}/memory.peak`) ?? 0) / 1048576,
      anon: of("anon"),
      shmem: of("shmem"),
      cache: of("file") - of("shmem"),
      // What can't be dropped: anonymous and shared memory and the kernel's own, less its caches.
      need: of("anon") + of("shmem") + of("kernel") - of("slab_reclaimable"),
    };
    const had = all[name];
    if (had === undefined) all[name] = row;
    else for (const key of Object.keys(row)) had[key] += row[key];
  }
  return all;
}

function kindOf(pid, root) {
  if (pid === root) return "web";
  const cmd = (read(`/proc/${pid}/cmdline`) ?? "").replaceAll("\0", " ");
  if (/headless_shell|chrome/i.test(cmd)) return "chromium";
  if (/typescript|\btsc\b|tsgo/.test(cmd)) return "typecheck";
  if (/^\S*docker/.test(cmd)) return "docker-cli";
  if (/^\S*git\b/.test(cmd)) return "git";
  return cmd === "" ? "gone" : "other-child";
}

function processes(root, extra) {
  const parent = new Map();
  const comm = new Map();
  for (const each of readdirSync("/proc")) {
    if (!/^\d+$/.test(each)) continue;
    const stat = read(`/proc/${each}/stat`);
    if (stat === undefined) continue;
    const end = stat.lastIndexOf(")");
    comm.set(Number(each), stat.slice(stat.indexOf("(") + 1, end));
    parent.set(Number(each), Number(stat.slice(end + 4).split(" ")[0]));
  }
  const under = (pid) => {
    for (let at = pid, i = 0; at > 1 && i < 40; at = parent.get(at) ?? 0, i += 1) {
      if (at === root) return true;
    }
    return false;
  };
  const all = {};
  for (const pid of parent.keys()) {
    const name = comm.get(pid);
    const mine = root > 0 && under(pid);
    const daemon = extra && /^(dockerd|containerd|containerd-shim.*|docker-proxy|runsc.*|exe)$/.test(name);
    if (!mine && !daemon) continue;
    const text = read(`/proc/${pid}/smaps_rollup`);
    if (text === undefined || text === "") continue;
    const kind = mine ? kindOf(pid, root) : `host:${name.startsWith("containerd-shim") ? "shim" : name}`;
    const row = {
      n: 1,
      pss: kb(text, "Pss"),
      anon: kb(text, "Pss_Anon"),
      shmem: kb(text, "Pss_Shmem"),
      file: kb(text, "Pss_File"),
      rss: kb(text, "Rss"),
    };
    if (kind === "web") {
      row.hwm = kb(read(`/proc/${pid}/status`) ?? "", "VmHWM");
      row.threads = Number(/^Threads:\s+(\d+)/m.exec(read(`/proc/${pid}/status`) ?? "")?.[1] ?? 0);
    }
    const had = all[kind];
    if (had === undefined) all[kind] = row;
    else for (const key of Object.keys(row)) had[key] = (had[key] ?? 0) + row[key];
  }
  return all;
}

let tick = 0;
setInterval(() => {
  const root = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
  const mem = read("/proc/meminfo") ?? "";
  const line = {
    t: Date.now(),
    proc: processes(root, true),
    cg: containers(),
    host: { available: kb(mem, "MemAvailable"), total: kb(mem, "MemTotal"), swapUsed: kb(mem, "SwapTotal") - kb(mem, "SwapFree") },
  };
  tick += 1;
  appendFileSync(out, `${JSON.stringify(line, (_k, v) => (typeof v === "number" ? Math.round(v * 10) / 10 : v))}\n`);
}, Number(every));
