import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gitBytes } from "../checks/files.ts";
import type { History } from "./dashboard.ts";
import { historyRoot, loadHistory, rebuild, runId } from "./history.ts";
import { gradeSummary, metrics } from "./metrics.ts";

const repository = "ask-dipper/evals";
const github = `https://github.com/${repository}.git`;
export function requirePrivate(identity: string): void {
  if (identity.trim() !== `${repository} private`) {
    throw new Error(`Expected the private ${repository} repository`);
  }
}
function verifyDestination() {
  requirePrivate(
    execFileSync(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        `repos/${repository}`,
        "--jq",
        '[.full_name,.visibility] | join(" ")',
      ],
      { encoding: "utf8", timeout: 30000 },
    ),
  );
}

async function runs(root: string, archived: boolean) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await lstat(root)).isDirectory()) {
    throw new Error(`Expected a directory: ${root}`);
  }
  const result = new Map<string, History>();
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!runId.test(entry.name)) {
      continue;
    }
    const dir = join(root, entry.name);
    if (
      !entry.isDirectory() ||
      (await readdir(dir, { withFileTypes: true })).some((f) => f.isSymbolicLink())
    ) {
      throw new Error(`Unsafe experiment directory: ${dir}`);
    }
    const history = await loadHistory(dir);
    if (history?.complete === true && history.records.length) {
      history.records.sort((a, b) => a.job.id.localeCompare(b.job.id));
      result.set(entry.name, history);
    } else if (archived) {
      throw new Error(`Cannot read archived experiment ${entry.name}. Check your Dipper version.`);
    } else {
      console.warn(`Skipping incomplete experiment ${entry.name}`);
    }
  }
  return result;
}
function summary({ manifest, records }: History) {
  return manifest.experiment.variants.map(({ name }) => {
    const attempts = records.filter((r) => r.job.variant === name);
    return {
      name,
      attempts: attempts.length,
      ...metrics(attempts),
      grading: gradeSummary(manifest, attempts),
    };
  });
}
async function save(root: string, id: string, history: History, publish: boolean) {
  const dir = await mkdtemp(join(root, ".incoming-"));
  try {
    await writeFile(join(dir, "manifest.json"), JSON.stringify(history.manifest));
    for (const record of history.records) {
      await writeFile(join(dir, `${record.job.id}.attempt.json`), JSON.stringify(record), {
        flag: "wx",
      });
    }
    if (publish) {
      await writeFile(join(dir, "summary.json"), JSON.stringify(summary(history), null, 2));
    }
    await rename(dir, join(root, id));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
function answerColumns({ grading, attempts }: ReturnType<typeof summary>[number]) {
  return grading
    ? `${String(grading.correct)}/${String(attempts)} | ${String(grading.review)} | ${String(grading.safetyFlags)}`
    : "— | — | —";
}
function leaderboard(all: Map<string, History>) {
  const lines = [
    "# Dipper Acme experiments",
    "",
    "Synthetic records only. Run `pnpm eval:sync` in Dipper for the full dashboard. Compare variants within a run only.",
    "",
    "Run | Experiment | Variant | Correct | Review | Safety flags | Strict passes | Median ms | USD per strict pass",
    "--- | --- | --- | --- | --- | --- | --- | --- | ---",
  ];
  for (const [id, history] of [...all].sort((a, b) =>
    b[1].manifest.at.localeCompare(a[1].manifest.at),
  )) {
    for (const row of summary(history)) {
      lines.push(
        `[${id.slice(0, 8)}](experiments/${id}) | ${history.manifest.experiment.name} | ${row.name} | ${answerColumns(row)} | ${String(row.successes)}/${String(row.attempts)} | ${String(row.median ?? "—")} | ${row.perSuccess?.toFixed(5) ?? "—"}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
async function transfer(local: string, repo: string, publish: boolean) {
  const archive = join(repo, "experiments");
  const remote = await runs(archive, true);
  const disk = await runs(local, false);
  const source = publish ? disk : remote;
  const target = publish ? remote : disk;
  const root = publish ? archive : local;
  const existing = new Set(await readdir(root));
  let count = 0;
  for (const [id, history] of source) {
    if (existing.has(id)) {
      if (!isDeepStrictEqual(target.get(id), history)) {
        throw new Error(`Conflicting experiment ${id}; refusing to overwrite it`);
      }
      continue;
    }
    await save(root, id, history, publish);
    target.set(id, history);
    count++;
  }
  if (publish && count) {
    const readme = join(repo, "README.md");
    if (!(await lstat(readme)).isFile()) {
      throw new Error("Expected an archive README");
    }
    await writeFile(readme, leaderboard(remote));
  }
  return count;
}

export async function exchange(
  action: "publish" | "sync",
  local: string,
  remote = github,
): Promise<number> {
  if (remote === github) {
    verifyDestination();
  } else if (!remote.startsWith("file:///")) {
    throw new Error("Expected a local test repository");
  }
  const repo = await mkdtemp(join(tmpdir(), "dipper-evals-"));
  const git = (...args: string[]) =>
    gitBytes([
      "-C",
      repo,
      "-c",
      "credential.helper=",
      "-c",
      "credential.helper=!gh auth git-credential",
      ...args,
    ]);
  try {
    git("clone", "--quiet", "--depth=1", "--branch=main", remote, ".");
    const count = await transfer(local, repo, action === "publish");
    if (action === "sync") {
      await rebuild(local);
    } else if (count) {
      git("add", "--force", "--", "experiments", "README.md");
      git(
        "-c",
        "user.name=Dipper Acme",
        "-c",
        "user.email=evals@dipper.invalid",
        "commit",
        "-m",
        `Archive ${String(count)} Acme experiment(s)`,
      );
      if (remote === github) {
        verifyDestination();
      }
      git("push", "origin", "HEAD:main");
    }
    return count;
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const [action, ...extra] = process.argv.slice(2);
  if ((action !== "publish" && action !== "sync") || extra.length) {
    throw new Error("Expected publish or sync without arguments");
  }
  const count = await exchange(action, historyRoot);
  console.log(
    `${action === "publish" ? "Published" : "Restored"} ${String(count)} new experiment(s).`,
  );
  if (action === "sync") {
    console.log(join(historyRoot, "index.html"));
  }
}
