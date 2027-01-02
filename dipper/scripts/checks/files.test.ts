import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { expect, test } from "bun:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { NODE } from "../test/node.ts";
import { OWN_PATHS, REPO, ROOT } from "./files.ts";

test("keeps Dipper's paths intact, including both names of a staged or committed rename", () => {
  const repo = mkdtempSync(join(tmpdir(), "dipper-paths-"));
  try {
    const run = (command: string, ...args: string[]): string => {
      const cwd = join(repo, "dipper");
      const { status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: "utf8" });
      if (status !== 0) {
        throw new Error(stderr);
      }
      return stdout;
    };
    const git = (...args: string[]) => run("git", "-c", "core.hooksPath=/dev/null", ...args);
    const write = (path: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), "text\n");
    };
    for (const name of ["files.ts", "py-test.ts"]) {
      const path = join("scripts/checks", name);
      cpSync(resolve(ROOT, path), join(repo, "dipper", path));
    }
    git("init", "--quiet", "-b", "main", "..");
    git("config", "user.name", "Dipper Test");
    git("config", "user.email", "test@example.com");
    git("config", "commit.gpgsign", "false");
    git("config", "diff.relative", "true");
    write("dipper/original.py");
    write("dipper/query.sql");
    git("add", "..");
    git("commit", "--quiet", "--message", "Base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    const workflows = ["dipper", "connectors", "contract"].map(
      (name) => `.github/workflows/${name}.yml`,
    );
    ["dipper/committed.sql", "connectors/committed.sql", "README.md", ...workflows].forEach(write);
    git("mv", "original.py", "café.md");
    git("add", "..");
    git("commit", "--quiet", "--message", "Both sides");
    git("mv", "query.sql", "from -> to.md");
    write("dipper/multi\nline.ts");
    ["dipper/new.py", "connectors/new.py"].forEach(write);

    const code = `
      import { repoFiles } from "./scripts/checks/files.ts";
      import { changedSinceBase } from "./scripts/checks/py-test.ts";
      console.log(JSON.stringify({ files: repoFiles(), changed: changedSinceBase() }));`;
    const found: unknown = JSON.parse(run(NODE, "--input-type=module", "--eval", code));
    expect(found).toEqual({
      changed: [
        "../.github/workflows/dipper.yml",
        "café.md",
        "committed.sql",
        "original.py",
        "from -> to.md",
        "query.sql",
        "multi\nline.ts",
        "new.py",
      ],
      files: [
        "multi\nline.ts",
        "new.py",
        "café.md",
        "committed.sql",
        "from -> to.md",
        "scripts/checks/files.ts",
        "scripts/checks/py-test.ts",
      ],
    });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

const workflow: unknown = parse(
  readFileSync(resolve(REPO, ".github/workflows/dipper.yml"), "utf8"),
);

test("dipper.yml runs for, and compares, the same paths", () => {
  const folders = new Set(["dipper", "templates", ".githooks"]);
  const paths = OWN_PATHS.map((path) => (path === "." ? "dipper" : path.replace(":/", ""))).map(
    (path) => (folders.has(path) ? `${path}/**` : path),
  );
  expect(workflow).toMatchObject({
    on: { push: { paths } },
    env: { OWN_PATHS: OWN_PATHS.join(" ") },
  });
});

const Checkouts = Type.Object({
  jobs: Type.Record(
    Type.String(),
    Type.Object({
      steps: Type.Optional(
        Type.Array(
          Type.Object({
            uses: Type.Optional(Type.String()),
            with: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
          }),
        ),
      ),
    }),
  ),
});

test.each([
  ["dipper.yml", "test"],
  ["dipper.yml", "python"],
  ["stack.yml", "stack"],
])("%s's %s job checks out no Dipper Connectors, so Dipper is tested without it", (file, job) => {
  const text = readFileSync(resolve(REPO, ".github/workflows", file), "utf8");
  const steps = Value.Parse(Checkouts, parse(text)).jobs[job]?.steps ?? [];
  const checkout = steps.find(({ uses }) => (uses ?? "").startsWith("actions/checkout@"));
  expect(checkout?.with).toMatchObject({
    "sparse-checkout": "/dipper/\n/templates/\n/.githooks/\n/.github/\n",
    "sparse-checkout-cone-mode": false,
  });
});

const Steps = Type.Object({
  jobs: Type.Record(
    Type.String(),
    Type.Object({
      steps: Type.Optional(
        Type.Array(
          Type.Object({ id: Type.Optional(Type.String()), run: Type.Optional(Type.String()) }),
        ),
      ),
    }),
  ),
});

/** The script of one step in dipper.yml. */
function stepScript(job: string, step: string): string {
  const steps = Value.Parse(Steps, workflow).jobs[job]?.steps ?? [];
  return steps.find(({ id }) => id === step)?.run ?? "exit 1";
}

test("until a push has passed, a push is compared with the commit that added the workflow", () => {
  const repo = mkdtempSync(join(tmpdir(), "dipper-base-"));
  try {
    mkdirSync(join(repo, "dipper"));
    const run = (command: string, args: readonly string[], env: Record<string, string> = {}) => {
      const { status, stdout, stderr } = spawnSync(command, args, {
        cwd: join(repo, "dipper"),
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", HOME: repo, ...env },
      });
      if (status !== 0) {
        throw new Error(stderr);
      }
      return stdout.trim();
    };
    const git = (...args: string[]) =>
      run("git", ["-c", "user.name=Dipper Test", "-c", "user.email=test@example.com", ...args]);
    const commit = (path: string, text: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
      git("add", "..");
      git("commit", "--quiet", "--message", path);
      return git("rev-parse", "HEAD");
    };
    const base = (passed: string) => {
      const script = stepScript("checks", "base");
      run("bash", ["-euo", "pipefail", "-c", script], { PASSED: passed });
      return git("rev-parse", "refs/dipper/pushed-from");
    };
    git("init", "--quiet", "-b", "main", "..");
    git("remote", "add", "origin", repo);
    commit(".github/workflows/check.yml", "name: check\n");
    // Git would call this a rename, not a new file.
    git("mv", "../.github/workflows/check.yml", "../.github/workflows/dipper.yml");
    const moved = commit("dipper/a.ts", "first\n");
    expect(base("")).toBe(moved);
    commit(".github/workflows/dipper.yml", "name: Dipper\n");
    const later = commit("dipper/a.ts", "second\n");
    expect(base("")).toBe(moved);
    expect(base(later)).toBe(later);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

const Jobs = Type.Object({
  permissions: Type.Record(Type.String(), Type.String()),
  jobs: Type.Record(
    Type.String(),
    Type.Object({
      if: Type.Optional(Type.String()),
      needs: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
      permissions: Type.Optional(Type.Record(Type.String(), Type.String())),
    }),
  ),
});

interface Start {
  readonly event: "push" | "schedule" | "workflow_dispatch";
  readonly branch: string;
  readonly run?: string;
  /** What last-pass gave. */
  readonly outputs: Readonly<Record<string, string>>;
  /** Jobs that ended otherwise than with success. */
  readonly ended?: Readonly<Record<string, string>>;
}

/** The jobs of dipper.yml that run, by its own conditions. Each succeeds unless `ended` says otherwise. */
function jobsOf({ event, branch, run = "", outputs, ended = {} }: Start): string[] {
  const { jobs } = Value.Parse(Jobs, workflow);
  const results: Record<string, { result: string; outputs: typeof outputs }> = {};
  // Each job comes after those it needs.
  for (const [name, job] of Object.entries(jobs)) {
    const before = [job.needs ?? []].flat();
    const condition = job.if ?? "true";
    const runs: unknown = runInNewContext(
      condition.replaceAll(/\bneeds\.([\w-]+)/gu, 'needs["$1"]'),
      {
        github: { ref: `refs/heads/${branch}`, event_name: event },
        inputs: { run },
        needs: Object.fromEntries(before.map((need) => [need, results[need]])),
        contains: (list: string[], item: string) => list.includes(item),
        fromJSON: JSON.parse,
        always: () => true,
        cancelled: () => false,
      },
    );
    // Without a status function, a job needs all of those before it to succeed.
    const ready =
      /\b(?:always|cancelled)\(\)/u.test(condition) ||
      before.every((need) => results[need]?.result === "success");
    results[name] = {
      result: runs === true && ready ? (ended[name] ?? "success") : "skipped",
      outputs,
    };
  }
  return Object.keys(results).filter((name) => results[name]?.result !== "skipped");
}

const BRANCH = { event: "workflow_dispatch", branch: "faster" } as const;
const NIGHTLY = { channel: "nightly", publish: "false", scope: "related" };
const STABLE = { channel: "stable", publish: "false", scope: "full" };
const RECOVERS = { channel: "none", publish: "true", scope: "full" };
const TESTS = ["last-pass", "checks", "test", "stack"];

test.each([
  ["all", ["last-pass", "checks", "python", "test", "stack"]],
  ["affected", TESTS],
  ["checks", ["last-pass", "checks"]],
  ["unit", ["last-pass", "test"]],
  ["python", ["last-pass", "python"]],
  ["stack", ["last-pass", "stack"]],
])("a branch's run of %s tests that and publishes nothing", (run, jobs) => {
  expect(jobsOf({ ...BRANCH, run, outputs: { scope: "full" } })).toEqual(jobs);
  // Not even if last-pass said there was something to publish.
  for (const outputs of [NIGHTLY, STABLE, RECOVERS]) {
    const ran = jobsOf({ ...BRANCH, run, outputs });
    expect(ran).not.toContain("nightly");
    expect(ran).not.toContain("release");
  }
});

test("only the jobs that publish can write", () => {
  const { permissions, jobs } = Value.Parse(Jobs, workflow);
  expect(permissions).toEqual({ contents: "read", actions: "read" });
  const own = Object.keys(jobs).filter((name) => jobs[name]?.permissions !== undefined);
  expect(own).toEqual(["nightly", "release"]);
});

test("a job that can write runs only actions pinned to a commit", () => {
  const Publishing = Type.Object({
    jobs: Type.Record(
      Type.String(),
      Type.Object({
        permissions: Type.Optional(Type.Unknown()),
        steps: Type.Optional(Type.Array(Type.Object({ uses: Type.Optional(Type.String()) }))),
      }),
    ),
  });
  const folder = resolve(REPO, ".github/workflows");
  const uses = readdirSync(folder).flatMap((file) => {
    const { jobs } = Value.Parse(Publishing, parse(readFileSync(join(folder, file), "utf8")));
    return Object.values(jobs)
      .filter(({ permissions }) => permissions !== undefined)
      .flatMap(({ steps = [] }) => steps.flatMap((step) => step.uses ?? []));
  });
  expect(uses.length).toBeGreaterThan(4);
  expect(uses.filter((name) => !/@[0-9a-f]{40}$/u.test(name))).toEqual([]);
});

const MAIN = { branch: "main" } as const;

test("on main a push, a schedule and a manual run each run what they need, whatever `run` says", () => {
  expect(jobsOf({ ...MAIN, event: "push", outputs: NIGHTLY })).toEqual([...TESTS, "nightly"]);
  for (const run of ["all", "unit", "python"]) {
    const manual = { ...MAIN, event: "workflow_dispatch", run } as const;
    const tested = ["last-pass", "checks", "python", "test", "stack"];
    expect(jobsOf({ ...manual, outputs: STABLE })).toEqual([...tested, "release"]);
    expect(jobsOf({ ...manual, outputs: RECOVERS })).toEqual([...TESTS, "release"]);
  }
  const schedule = { ...MAIN, event: "schedule" } as const;
  const all = ["last-pass", "checks", "python", "test", "scheduled-stack", "release"];
  expect(jobsOf({ ...schedule, outputs: STABLE })).toEqual(all);
  const nothing = { ...RECOVERS, publish: "false" };
  const busy = ["last-pass", "test", "scheduled-stack"];
  expect(jobsOf({ ...schedule, outputs: nothing })).toEqual(busy);
  expect(jobsOf({ ...schedule, outputs: { ...nothing, scope: "skip" } })).toEqual(["last-pass"]);
});

test.each([
  ["push", NIGHTLY, ["last-pass", "checks", "test", "stack"]],
  ["workflow_dispatch", STABLE, ["last-pass", "checks", "python", "test", "stack"]],
  ["schedule", STABLE, ["last-pass", "checks", "python", "test", "scheduled-stack"]],
] as const)("a %s publishes only once every job has passed", (event, outputs, jobs) => {
  for (const job of jobs) {
    for (const result of ["failure", "cancelled"]) {
      const ran = jobsOf({ ...MAIN, event, outputs, ended: { [job]: result } });
      expect(ran).not.toContain("nightly");
      expect(ran).not.toContain("release");
    }
  }
});

/** Runs dipper.yml's step that chooses the unit tests, on a schedule with nothing to release. */
function scheduledScope(merge: readonly { path: string; daysAgo: number }[]): string {
  const repo = mkdtempSync(join(tmpdir(), "dipper-idle-"));
  try {
    mkdirSync(join(repo, "dipper"));
    const run = (command: string, args: readonly string[], env: Record<string, string>) => {
      const { status, stderr } = spawnSync(command, args, {
        cwd: join(repo, "dipper"),
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", HOME: repo, ...env },
      });
      if (status !== 0) {
        throw new Error(stderr);
      }
    };
    const git = (daysAgo: number, ...args: string[]) => {
      const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      run("git", ["-c", "user.name=Dipper Test", "-c", "user.email=test@example.com", ...args], {
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      });
    };
    git(9, "init", "--quiet", "-b", "main", "..");
    git(9, "commit", "--quiet", "--allow-empty", "--message", "Base");
    // Each change was written five days ago, on a branch merged to main later.
    for (const [index, { path, daysAgo }] of merge.entries()) {
      git(5, "switch", "--quiet", "--create", `branch-${String(index)}`, "main");
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), "text\n");
      git(5, "add", "..");
      git(5, "commit", "--quiet", "--message", `Change ${path}`);
      git(5, "switch", "--quiet", "main");
      git(daysAgo, "merge", "--quiet", "--no-ff", "--no-edit", `branch-${String(index)}`);
    }
    const script = stepScript("last-pass", "scope");
    const output = join(repo, "output");
    run("bash", ["-euo", "pipefail", "-c", script], {
      EVENT: "schedule",
      AFFECTED: "false",
      CHANNEL: "none",
      PUBLISH: "false",
      PASSED: "",
      OWN_PATHS: OWN_PATHS.join(" "),
      GITHUB_OUTPUT: output,
    });
    return readFileSync(output, "utf8").trim();
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test.each([
  ["runs when an older branch was merged today", [{ path: "dipper/a.ts", daysAgo: 0 }], "full"],
  [
    "runs when a workflow it runs changed",
    [{ path: ".github/workflows/stack.yml", daysAgo: 0 }],
    "full",
  ],
  ["skips when main was idle", [{ path: "dipper/a.ts", daysAgo: 3 }], "skip"],
  [
    "skips when only Dipper Connectors changed",
    [
      { path: "dipper/a.ts", daysAgo: 3 },
      { path: "connectors/a.py", daysAgo: 0 },
    ],
    "skip",
  ],
])("the nightly unit test run %s", (_, merges, scope) => {
  expect(scheduledScope(merges)).toBe(`scope=${scope}`);
});

test("each cache key names files that exist, or it would never change", () => {
  const files = [
    ...["dipper", "stack"].map((name) => `.github/workflows/${name}.yml`),
    "dipper/scripts/actions/setup-node-pnpm/action.yml",
  ];
  const patterns = files.flatMap((file) =>
    [...readFileSync(resolve(REPO, file), "utf8").matchAll(/hashFiles\(([^)]+)\)/g)].flatMap(
      ([, list = ""]) => [...list.matchAll(/'([^']+)'/g)].map(([, pattern = ""]) => pattern),
    ),
  );
  expect(patterns.length).toBeGreaterThan(0);
  expect(
    patterns.filter((pattern) => !existsSync(resolve(REPO, pattern.replace("/**", "")))),
  ).toEqual([]);
});
