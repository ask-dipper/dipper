// The rules the repo's workflows share. The library's own tests can't read its workflow, which is
// outside its folder, so what connectors.yml promises is tested here.
import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { tempFolder } from "../test/temp-folder.ts";
import { REPO, ROOT } from "./files.ts";

const Workflow = Type.Object({
  concurrency: Type.Optional(
    Type.Object({
      group: Type.String(),
      "cancel-in-progress": Type.Union([Type.Boolean(), Type.String()]),
    }),
  ),
  jobs: Type.Record(
    Type.String(),
    Type.Object({
      concurrency: Type.Optional(Type.String()),
      if: Type.Optional(Type.String()),
      steps: Type.Optional(
        Type.Array(
          Type.Object({ id: Type.Optional(Type.String()), run: Type.Optional(Type.String()) }),
        ),
      ),
    }),
  ),
});

function workflow(name: string) {
  const text = readFileSync(resolve(REPO, ".github/workflows", name), "utf8");
  return Value.Parse(Workflow, parse(text));
}

/** Runs connectors.yml's routing step by hand on main, with changelog entries to release. */
async function route(dbtTests: string): Promise<string> {
  const steps = workflow("connectors.yml").jobs["route"]?.steps ?? [];
  const script = steps.find(({ id }) => id === "route")?.run ?? "exit 1";
  const folder = await tempFolder();
  const bin = join(folder, "bin");
  mkdirSync(bin);
  mkdirSync(join(folder, "scripts"));
  writeFileSync(join(folder, "VERSION"), "1.0.0\n");
  writeFileSync(join(folder, "scripts/release-names.env"), "RELEASE_TAG_PREFIX=v\n");
  for (const [name, body] of [
    ["python3", 'if [ "$2" = --pending ]; then echo true; fi'],
    ["git", ""],
    ["gh", ""],
  ]) {
    writeFileSync(join(bin, name ?? ""), `#!/bin/sh\n${body ?? ""}\n`, { mode: 0o755 });
  }
  const { status, stdout, stderr } = spawnSync("bash", ["-e", "-c", script], {
    cwd: folder,
    encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      EVENT: "workflow_dispatch",
      REF: "refs/heads/main",
      SCOPE: "all",
      DBT_TESTS: dbtTests,
      GITHUB_OUTPUT: join(folder, "output"),
    },
  });
  if (status !== 0) {
    throw new Error(stderr);
  }
  return stdout;
}

test.each([
  ["auto", "true"],
  ["all", "true"],
  ["none", "false"],
])(
  "a run of the library's checks by hand with dbt_tests=%s releases: %s",
  async (tests, release) => {
    expect(await route(tests)).toContain(`release=${release}\n`);
  },
);

test.each(["dipper", "connectors"])(
  "in %s.yml a retried push cancels no newer one, and a tag update that started finishes",
  (name) => {
    const { concurrency, jobs } = workflow(`${name}.yml`);
    expect(concurrency?.group).toBe(
      `${name}-check-\${{ github.ref }}-\${{ github.event_name != 'push' && 'stable' || github.run_attempt == '1' && 'push' || 'retry' }}`,
    );
    expect(concurrency?.["cancel-in-progress"]).toStartWith(
      "${{ github.event_name == 'push' && github.run_attempt == '1'",
    );
    // The repo shares group names, so each workflow's nightly job needs one of its own.
    expect(jobs["nightly"]?.concurrency).toBe(`publish-${name}-nightly`);
    expect(jobs["nightly"]?.if).toStartWith("always() &&");
    const push = jobs["nightly"]?.steps?.find(({ run }) => run?.includes("git push") === true)?.run;
    expect(push).toContain("--force-with-lease=");
  },
);

test("every action another repo owns is pinned to a commit, since its tag can move", () => {
  const files = [
    ...globSync(".github/workflows/*.yml", { cwd: REPO }).map((path) => resolve(REPO, path)),
    ...globSync("scripts/actions/*/action.yml", { cwd: ROOT }).map((path) => resolve(ROOT, path)),
  ];
  const uses = files.flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/\buses: (?!\.\/)(.+)/g)].map(([, action]) => action),
  );
  expect(uses.length).toBeGreaterThan(0);
  expect(uses.filter((action) => !/^[\w./-]+@[0-9a-f]{40} # v[\d.]+$/.test(action ?? ""))).toEqual(
    [],
  );
});
