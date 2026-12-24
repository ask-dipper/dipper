// The native workflow can only run on GitHub. These hold it to what the code that downloads its
// builds expects, and to the limits that make its attestation worth trusting.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { PLATFORMS } from "@dipper/core/native";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { REPO, ROOT } from "./checks/files.ts";
import { NODE } from "./test/node.ts";

const Texts = Type.Record(Type.String(), Type.String());
const Workflow = Type.Object({
  on: Type.Unknown(),
  permissions: Type.Unknown(),
  jobs: Type.Record(
    Type.String(),
    Type.Object({
      permissions: Type.Optional(Type.Unknown()),
      if: Type.Optional(Type.String()),
      needs: Type.Optional(Type.Unknown()),
      strategy: Type.Optional(Type.Unknown()),
      outputs: Type.Optional(Texts),
      steps: Type.Array(
        Type.Object({
          id: Type.Optional(Type.String()),
          env: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
          uses: Type.Optional(Type.String()),
          run: Type.Optional(Type.String()),
        }),
      ),
    }),
  ),
});
const { on, permissions, jobs } = Value.Parse(
  Workflow,
  parse(readFileSync(resolve(REPO, ".github/workflows/native.yml"), "utf8")),
);

const HASH = "1".repeat(64);
let work = "";
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-native-workflow-"));
  mkdirSync(join(work, "bin"));
  // GitHub's CLI, for a release that release.json describes. It notes what it is told to delete.
  const gh = `#!/usr/bin/env bash
case "$1 $2 $*" in
  "release view "*" --json assets --jq "*) exec jq -r "\${@: -1}" "$WORK/release.json" ;;
  "release delete-asset "*) echo "$4" >> "$WORK/deleted" ;;
esac
`;
  writeFileSync(join(work, "bin/gh"), gh, { mode: 0o755 });
  writeFileSync(join(work, "deleted"), "");
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function stepOf(job: string, holds: (found: { id?: string; env?: object }) => boolean) {
  const found = jobs[job]?.steps.find(holds);
  if (found?.run === undefined) {
    throw new Error(`The ${job} job has no such step.`);
  }
  return found;
}
const comparing = stepOf("publish", ({ env }) => env !== undefined && "BUILT" in env);

/** Runs a step as GitHub does, and gives its exit status and the outputs it set. */
function run(script: string | undefined, cwd: string, env: Record<string, string> = {}) {
  const output = join(work, "output");
  writeFileSync(output, "");
  const tools = ["bash", "jq", "shasum"].map((name) => dirname(Bun.which(name) ?? "/usr/bin/x"));
  const { status } = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", script ?? ""],
    {
      cwd,
      env: {
        PATH: [join(work, "bin"), dirname(NODE), ...tools, "/usr/bin", "/bin"].join(":"),
        WORK: work,
        GITHUB_OUTPUT: output,
        HASH,
        ...env,
      },
    },
  );
  return { status, outputs: readFileSync(output, "utf8").trim().split("\n") };
}

/** Fills the release with the four libraries of `hash`, and its attestation in `state`. */
function fill(hash: string, state: string): string[] {
  const libraries = PLATFORMS.map((name) => `${name}-${hash}.node`);
  const assets = [
    ...libraries.map((name) => ({ name, state: "uploaded" })),
    { name: `linux-x64-${"2".repeat(64)}.node`, state: "uploaded" },
    { name: `${hash}.sigstore.json`, state },
  ];
  writeFileSync(join(work, "release.json"), JSON.stringify({ assets }));
  return [...libraries, `${hash}.sigstore.json`];
}

test("it builds, and publishes only with, every system setup:native downloads for", () => {
  const Matrix = Type.Object({
    matrix: Type.Object({ include: Type.Array(Type.Object({ platform: Type.String() })) }),
  });
  const { include } = Value.Parse(Matrix, jobs["build"]?.strategy).matrix;
  expect(include.map(({ platform }) => platform).toSorted()).toEqual(PLATFORMS.toSorted());
  expect(jobs["build"]?.outputs).toEqual(
    Object.fromEntries(
      PLATFORMS.map((name) => [name, `\${{ steps.library.outputs.${name} }}`] as const),
    ),
  );
  const built = PLATFORMS.map((name) => `${name} \${{ needs.build.outputs.${name} }}`);
  expect(String(comparing.env?.["BUILT"]).split("\n").toSorted()).toEqual(built.toSorted());
});

test("only the job that publishes, on main, may write or sign, and it runs no code of ours", () => {
  expect(on).toEqual({
    push: {
      branches: ["main"],
      paths: [
        "dipper/packages/core/native/**",
        "dipper/packages/core/src/native/file.ts",
        ".github/workflows/native.yml",
      ],
    },
    workflow_dispatch: null,
  });
  expect(permissions).toEqual({ contents: "read" });
  const { publish, ...others } = jobs;
  expect(Object.values(others).filter((job) => job.permissions !== undefined)).toEqual([]);
  expect(publish).toMatchObject({
    if: "github.ref == 'refs/heads/main'",
    needs: ["source", "build", "readers"],
    permissions: { contents: "write", "id-token": "write", attestations: "write" },
  });
  const uses = (publish?.steps ?? []).map((step) => step.uses ?? "").join("\n");
  expect(uses).not.toContain("actions/checkout@");
});

test("every action is pinned to a commit", () => {
  const uses = Object.values(jobs).flatMap(({ steps }) => steps.flatMap((step) => step.uses ?? []));
  expect(uses.length).toBeGreaterThan(4);
  expect(uses.filter((name) => !/@[0-9a-f]{40}$/u.test(name))).toEqual([]);
});

test("it skips sources whose attestation is there, not ones whose upload of it failed", () => {
  const { run: script } = stepOf("source", ({ id }) => id === "source");
  fill(HASH, "uploaded");
  const [named = "", published] = run(script, ROOT).outputs;
  expect(named).toMatch(/^hash=[0-9a-f]{64}$/u);
  expect(published).toBe("published=false");
  const hash = named.slice("hash=".length);
  fill(hash, "uploaded");
  expect(run(script, ROOT)).toEqual({ status: 0, outputs: [`hash=${hash}`, "published=true"] });
  fill(hash, "starter");
  expect(run(script, ROOT).outputs).toContain("published=false");
});

test("it publishes over what a failed run left, and never over a complete set", () => {
  const { run: script } = stepOf("publish", ({ id }) => id === "release");
  const deleted = () => readFileSync(join(work, "deleted"), "utf8").trim().split("\n");
  fill(HASH, "uploaded");
  expect(run(script, work)).toEqual({ status: 0, outputs: [""] });
  expect(deleted()).toEqual([""]);
  const left = fill(HASH, "starter");
  expect(run(script, work)).toEqual({ status: 0, outputs: ["publish=true"] });
  expect(deleted()).toEqual(left);
});

test("it signs only the libraries the build jobs made", () => {
  mkdirSync(join(work, "library"));
  const path = (name: string) => join(work, "library", `${name}-${HASH}.node`);
  const built = PLATFORMS.map((name) => {
    writeFileSync(path(name), name);
    // What the build job states about the same file.
    const { run: script } = stepOf("build", ({ id }) => id === "library");
    const { outputs } = run(script, work, { PLATFORM: name, LIBRARY: path(name) });
    expect(outputs).toEqual([`${name}=${createHash("sha256").update(name).digest("hex")}`]);
    return outputs.join("").replace("=", " ");
  });
  const compare = (lines: string[]) => run(comparing.run, work, { BUILT: lines.join("\n") }).status;
  expect(compare(built)).toBe(0);
  expect(compare(built.with(0, `${PLATFORMS[0] ?? ""} `))).toBe(1);
  writeFileSync(path("extra"), "extra");
  expect(compare(built)).toBe(1);
  rmSync(path("extra"));
  writeFileSync(path("linux-x64"), "swapped by a package the tests ran");
  expect(compare(built)).toBe(1);
  rmSync(path("linux-x64"));
  expect(compare(built)).toBe(1);
});

test("no npm package runs in the jobs that build and publish", () => {
  for (const name of ["source", "build", "publish"]) {
    const scripts = (jobs[name]?.steps ?? []).map((found) => found.run ?? "").join("\n");
    expect(scripts).not.toMatch(/^\s*(?:pnpm|npm|npx|corepack)\b/mu);
  }
});
