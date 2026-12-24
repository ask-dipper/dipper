// Dipper's docs link into Dipper Connectors, whose pushes don't run dipper.yml. A file or heading renamed
// there must not hold back Dipper's releases, so `check:docs` leaves those links to `check:links`,
// which only contract.yml runs in CI.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { NODE } from "../test/node.ts";
import { REPO, ROOT } from "./files.ts";

const { scripts } = Value.Parse(
  Type.Object({ scripts: Type.Record(Type.String(), Type.String()) }),
  JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")),
);

let repo: string;

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};

/** Runs a check's remark in the made-up repo, and returns the links it says are broken. */
function brokenLinks(check: string): string[] {
  const [remark = ""] = (scripts[check] ?? "exit 1").split(" && ");
  const { stderr } = spawnSync("sh", ["-c", remark], {
    cwd: join(repo, "dipper"),
    encoding: "utf8",
    env: { PATH: `${join(ROOT, "node_modules/.bin")}:${dirname(NODE)}:/usr/bin:/bin` },
  });
  return [
    ...stripVTControlCharacters(stderr).matchAll(/Cannot find (?:file|heading for) `([^`]+)`/g),
  ].map(([, link = ""]) => link);
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "dipper-links-"));
  for (const path of [
    ".remarkrc.js",
    ".remarkignore",
    "package.json",
    "scripts/checks/docs-links.ts",
    "scripts/checks/files.ts",
  ]) {
    cpSync(resolve(ROOT, path), join(repo, "dipper", path));
  }
  symlinkSync(join(ROOT, "node_modules"), join(repo, "dipper/node_modules"));
  write("README.md", "[e](gone-root.md)\n");
  write("AGENTS.md", "");
  write(".github/a.md", "");
  write("connectors/README.md", "# Dipper Connectors\n\n[Gone](gone-inside.md)\n");
  write(
    "dipper/docs/guide.md",
    "[a](../../connectors/gone.md) [b](../../connectors/README.md#gone) [c](../../connectors/README.md) [d](gone.md)\n",
  );
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

test("check:docs reads the links between Dipper's own files", () => {
  expect(brokenLinks("check:docs")).toEqual(["gone.md"]);
});

test("check:links also reads Dipper's links into Dipper Connectors, and the root's", () => {
  expect(brokenLinks("check:links").toSorted()).toEqual([
    "#gone",
    "../../connectors/gone.md",
    "gone-root.md",
    "gone.md",
  ]);
});

const workflow = (name: string) => readFileSync(resolve(REPO, ".github/workflows", name), "utf8");

test("only contract.yml, which blocks no release, runs check:links", () => {
  expect(workflow("dipper.yml")).toContain('new Set(["check:test", "check:links", ');
  expect(workflow("contract.yml")).toContain("- run: pnpm check:links\n");
  const { on } = Value.Parse(
    Type.Object({ on: Type.Object({ push: Type.Object({ paths: Type.Array(Type.String()) }) }) }),
    parse(workflow("contract.yml")),
  );
  expect(on.push.paths).toContain("connectors/**");
  expect(on.push.paths).toContain("**/*.md");
});
