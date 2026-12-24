// The rules the repo's workflows share. The library's own tests can't read its workflow, which is
// outside its folder, so what connectors.yml promises is tested here.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { tempFolder } from "../test/temp-folder.ts";
import { REPO } from "./files.ts";

const Workflow = Type.Object({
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
