import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TArrayOptions, Type } from "typebox";
import { describe, expect, it } from "bun:test";
import {
  changelogRuleProblems,
  commandShapes,
  mergedChangelogProblems,
  readVersion,
  SHAPES_FILE,
  shapesProblems,
  versionProblems,
} from "./changelog.ts";

const CHANGELOG = `# Changelog

## Unreleased

## 1.1.0

- Breaking: \`query.run\` takes \`measures\` only. Upgrade step: scripts rename \`metrics\`.

## 1.0.0

- The first release. Upgrade step: none.
`;

const WITH_ENTRY = CHANGELOG.replace(
  "## Unreleased\n",
  "## Unreleased\n\n- New. Upgrade step: none.\n",
);

describe("versionProblems", () => {
  it("passes a version that is the newest section, under an empty Unreleased", () => {
    expect(versionProblems("1.1.0", CHANGELOG)).toEqual([]);
  });

  it("refuses a VERSION with spaces, though its section matches", () => {
    const spaced = CHANGELOG.replace("## 1.1.0", "## 1.1.0 ");
    expect(versionProblems(readVersion("1.1.0 \n"), spaced)).toEqual([
      "VERSION is 1.1.0 , not MAJOR.MINOR.PATCH.",
    ]);
    expect(readVersion("1.1.0\n\n")).toBe("1.1.0");
  });

  it.each([
    ["1.2.0", CHANGELOG, /no "## 1\.2\.0" section/u],
    ["1.0.0", CHANGELOG, /not the newest section/u],
    ["1.1.0", WITH_ENTRY, /"## Unreleased" has entries/u],
    ["1.1.0", CHANGELOG.replace("## Unreleased\n", ""), /starts with "## Unreleased"/u],
    ["1.1.0", CHANGELOG.replace(/- Breaking:[^\n]+\n/u, ""), /lists no changes/u],
  ])("refuses %s", (version, changelog, problem) => {
    expect(versionProblems(version, changelog).join("\n")).toMatch(problem);
  });
});

describe("changelogRuleProblems", () => {
  it.each([SHAPES_FILE, "scripts/client-new/files.ts"])(
    "refuses a change to %s without a CHANGELOG.md entry",
    (path) => {
      expect(changelogRuleProblems([path]).join("\n")).toMatch(
        new RegExp(`${path}.*CHANGELOG\\.md`, "su"),
      );
      expect(changelogRuleProblems([path, "CHANGELOG.md"])).toEqual([]);
    },
  );

  it("refuses a change to VERSION, which only the release job makes", () => {
    expect(changelogRuleProblems(["VERSION", "CHANGELOG.md"]).join("\n")).toMatch(
      /VERSION changed\. Only the release job/u,
    );
  });

  it("passes changes nothing here watches, and a checkout with nothing to compare with", () => {
    expect(changelogRuleProblems(["packages/core/src/commands/query.ts", "README.md"])).toEqual([]);
    expect(changelogRuleProblems(undefined)).toEqual([]);
  });
});

it("passes a release commit followed by new entries, and names a later unlogged shape change", async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), "dipper-changelog-")));
  const run = (args: readonly string[]) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=T", "-c", "user.email=t@t.t", ...args], {
      encoding: "utf8",
    });
  run(["init", "--quiet", "--initial-branch=main"]);
  await mkdir(join(repo, "packages", "core"), { recursive: true });
  await writeFile(join(repo, SHAPES_FILE), "{}\n");
  await writeFile(join(repo, "VERSION"), "1.0.0\n");
  await writeFile(join(repo, "CHANGELOG.md"), WITH_ENTRY);
  run(["add", "."]);
  run(["commit", "--quiet", "--message=Base"]);
  const base = run(["rev-parse", "HEAD"]).trim();

  // The release job's commit, then a change that adds a new entry under Unreleased.
  await writeFile(join(repo, "VERSION"), "1.1.0\n");
  await writeFile(join(repo, "CHANGELOG.md"), CHANGELOG);
  run(["commit", "--quiet", "--all", "--message=Release v1.1.0"]);
  run(["tag", "--annotate", "v1.1.0", "--message=Dipper 1.1.0"]);
  await writeFile(join(repo, "CHANGELOG.md"), WITH_ENTRY);
  run(["commit", "--quiet", "--all", "--message=Log a change"]);
  expect(mergedChangelogProblems(run, base)).toEqual([]);

  await writeFile(join(repo, SHAPES_FILE), '{"query.run":"changed"}\n');
  run(["commit", "--quiet", "--all", "--message=Change query shape"]);
  const original = run(["rev-parse", "HEAD"]).trim();
  const unlogged = original.slice(0, 12);
  const repair = (sha: string) =>
    WITH_ENTRY.replace("- New.", `- Query now returns totals. <!-- repairs ${sha} -->`);
  await writeFile(join(repo, "CHANGELOG.md"), repair(unlogged));
  run(["commit", "--quiet", "--all", "--message=Short reference"]);
  await writeFile(join(repo, "VERSION"), "1.2.0\n");
  run(["commit", "--quiet", "--all", "--message=Bump VERSION by hand"]);
  const bumped = run(["rev-parse", "--short=12", "HEAD"]).trim();
  const problems = mergedChangelogProblems(run, base);
  expect(problems[0]).toContain(`${unlogged}: ${SHAPES_FILE} changed`);
  const later = problems.slice(1);
  expect(later.length).toBeGreaterThan(0);
  for (const problem of later) {
    expect(problem).toContain(`${bumped}: VERSION changed, but not in a release.`);
  }
  await writeFile(join(repo, "CHANGELOG.md"), repair(original));
  run(["commit", "--quiet", "--all", "--message=Log the missing change"]);
  expect(mergedChangelogProblems(run, base)).toEqual(later);

  // A manual release does not advance the last successful push.
  const shipped = repair(original).replace("## Unreleased", "## Unreleased\n\n## 1.3.0");
  await writeFile(join(repo, "CHANGELOG.md"), shipped);
  await writeFile(join(repo, "VERSION"), "1.3.0\n");
  run(["commit", "--quiet", "--all", "--message=Release v1.3.0"]);
  run(["tag", "--annotate", "v1.3.0", "--message=Dipper 1.3.0"]);
  expect(mergedChangelogProblems(run, base)).toEqual(later);
});

describe("commandShapes", () => {
  const command = (input: TArrayOptions, description = "Runs a query.") => ({
    name: "query.run",
    description,
    role: "viewer",
    effects: "read",
    input: Type.Object({ measures: Type.Array(Type.String(), input) }),
    output: Type.Object({ rows: Type.Array(Type.Unknown()) }),
  });

  it("keeps one short fingerprint per command, by name", () => {
    const shapes = commandShapes([command({}), { ...command({}), name: "cube.list" }]);
    expect(Object.keys(shapes)).toEqual(["cube.list", "query.run"]);
    expect(shapes["query.run"]).toMatch(/^[0-9a-f]{8}$/u);
  });

  it("changes with the input, but not with descriptions or key order", () => {
    const base = Object.values(commandShapes([command({})]));
    const described = command({ description: "What to count." }, "Counts.");
    expect(Object.values(commandShapes([described]))).toEqual(base);
    const reordered = { ...command({}), output: command({}).output, input: command({}).input };
    expect(Object.values(commandShapes([reordered]))).toEqual(base);
    expect(Object.values(commandShapes([command({ minItems: 1 })]))).not.toEqual(base);
    expect(Object.values(commandShapes([{ ...command({}), role: "editor" }]))).not.toEqual(base);
  });

  it.each([
    { mcp: false },
    { agent: false },
    { chatOnly: true },
    { webSession: true },
    { support: true },
    { admin: true },
    { orSupport: true },
    { orAdmin: true },
    { starts: "run" },
  ])("changes when where or by whom the command runs changes: %o", (flag) => {
    const base = Object.values(commandShapes([command({})]));
    expect(Object.values(commandShapes([{ ...command({}), ...flag }]))).not.toEqual(base);
  });

  it("keeps the names of properties called title or description", () => {
    const limited = (maxLength: number) =>
      Object.values(
        commandShapes([
          {
            ...command({}),
            input: Type.Object({
              title: Type.String({ maxLength }),
              description: Type.String({ maxLength }),
            }),
          },
        ]),
      );
    expect(limited(60)).not.toEqual(limited(120));
  });

  it("keeps the words in values a schema accepts or defaults to", () => {
    const accepting = (title: string) => ({
      ...command({}),
      input: Type.Object({
        theme: Type.Literal(title),
        chart: Type.Object({}, { default: { title } }),
        style: Type.Unsafe({ enum: [{ title }] }),
      }),
    });
    const fingerprint = (title: string) => Object.values(commandShapes([accepting(title)]));
    expect(fingerprint("New")).not.toEqual(fingerprint("Old"));
    const shape = (value: object) => commandShapes([{ ...command({}), input: value }]);
    expect(shape({ const: { title: "Old" } })).not.toEqual(shape({ const: { title: "New" } }));
    expect(shape({ default: { title: "Old" } })).not.toEqual(shape({ default: { title: "New" } }));
    expect(shape({ enum: [{ title: "Old" }] })).not.toEqual(shape({ enum: [{ title: "New" }] }));
  });
});

describe("shapesProblems", () => {
  it("passes the file it would write, and refuses a stale or missing one", () => {
    const shapes = { "query.run": "0123456789abcdef" };
    const file = `${JSON.stringify(shapes, null, 2)}\n`;
    expect(shapesProblems(file, shapes)).toEqual([]);
    expect(shapesProblems(undefined, shapes).join("\n")).toMatch(/pnpm check:changelog --write/u);
    expect(shapesProblems("{}\n", shapes).join("\n")).toMatch(/query\.run/u);
  });
});
