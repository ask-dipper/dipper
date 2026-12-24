import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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
import { tempFolder } from "../test/temp-folder.ts";

const CHANGELOG = `# Changelog

## 1.1.0

- Breaking: \`query.run\` takes \`measures\` only. Upgrade step: scripts rename \`metrics\`.

## 1.0.0

- The first release. Upgrade step: none.
`;

const UNRELEASED = CHANGELOG.replace("## 1.1.0", "## Unreleased\n\n- New.\n\n## 1.1.0");

describe("versionProblems", () => {
  it("passes a version that is the newest section", () => {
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
    ["1.1.0", UNRELEASED, /An entry goes in a file of its own \(changes\/README\.md\)/u],
    ["1.1.0", CHANGELOG.replace(/- Breaking:[^\n]+\n/u, ""), /lists no changes/u],
  ])("refuses %s", (version, changelog, problem) => {
    expect(versionProblems(version, changelog).join("\n")).toMatch(problem);
  });
});

describe("changelogRuleProblems", () => {
  it.each([SHAPES_FILE, "scripts/client-new/files.ts"])(
    "refuses a change to %s without an entry",
    (path) => {
      expect(changelogRuleProblems([path]).join("\n")).toMatch(
        new RegExp(`${path}.*changes/README\\.md`, "su"),
      );
      expect(changelogRuleProblems([path, "changes/a.md"])).toEqual([]);
      // A release's changelog and the folder's guide are no entry.
      expect(changelogRuleProblems([path, "CHANGELOG.md", "changes/README.md"])).toHaveLength(1);
    },
  );

  it("refuses a change to VERSION, which only the release job makes", () => {
    expect(changelogRuleProblems(["VERSION", "changes/a.md"]).join("\n")).toMatch(
      /VERSION changed\. Only the release job/u,
    );
  });

  it("passes changes nothing here watches, and a checkout with nothing to compare with", () => {
    expect(changelogRuleProblems(["packages/core/src/commands/query.ts", "README.md"])).toEqual([]);
    expect(changelogRuleProblems(undefined)).toEqual([]);
  });
});

describe("mergedChangelogProblems", () => {
  /** A repo on main with one entry waiting, and what a test does to it. */
  async function mainWithEntry() {
    const repo = await tempFolder();
    const run = (args: readonly string[]) =>
      execFileSync("git", ["-C", repo, "-c", "user.name=T", "-c", "user.email=t@t.t", ...args], {
        encoding: "utf8",
      });
    run(["init", "--quiet", "--initial-branch=main"]);
    /** Commits these files, where undefined takes one away, and gives the commit. */
    const commit = async (message: string, files: Readonly<Record<string, string | undefined>>) => {
      for (const [path, text] of Object.entries(files)) {
        const file = join(repo, path);
        if (text === undefined) {
          await rm(file);
        } else {
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, text);
        }
      }
      run(["add", "--all"]);
      run(["commit", "--quiet", `--message=${message}`]);
      return run(["rev-parse", "HEAD"]).trim();
    };
    /** The release job's commit: it moves what is in changes/a.md under the version. */
    const release = async (version: string, entry: string) => {
      const changelog = CHANGELOG.replace("## 1.1.0", `## ${version}\n\n${entry}\n\n## 1.1.0`);
      const files = { VERSION: `${version}\n`, "CHANGELOG.md": changelog, [ENTRY]: undefined };
      await commit(`Release v${version}`, files);
      run(["tag", "--annotate", `v${version}`, `--message=Dipper ${version}`]);
    };
    const base = await commit("Base", {
      [SHAPES_FILE]: "{}\n",
      VERSION: "1.1.0\n",
      "CHANGELOG.md": CHANGELOG,
      "changes/README.md": "How to write an entry.\n",
      [ENTRY]: `${NEW}\n`,
    });
    return { run, commit, release, problems: () => mergedChangelogProblems(run, base) };
  }
  const ENTRY = "changes/a.md";
  const NEW = "- New. Upgrade step: none.";
  const repair = (sha: string) =>
    `- Query returns totals. <!-- repairs ${sha} --> Upgrade step: none.`;

  it("passes a release, and a shape change with an entry of its own", async () => {
    const { commit, release, problems } = await mainWithEntry();
    await release("1.2.0", NEW);
    await commit("Change query", { [SHAPES_FILE]: '{"query.run":"b"}\n', "changes/b.md": NEW });
    expect(problems()).toEqual([]);
  });

  it("refuses a shape change whose only entry change is to take one away", async () => {
    const { commit, problems } = await mainWithEntry();
    const sha = await commit("Change", { [SHAPES_FILE]: '{"a":"b"}\n', [ENTRY]: undefined });
    const [only = "", ...others] = problems();
    expect(only).toContain(`${sha.slice(0, 12)}: ${SHAPES_FILE} changed`);
    expect(others).toEqual([]);
  });

  it("refuses a release that leaves entries behind, or has no tag", async () => {
    const { commit, problems } = await mainWithEntry();
    const changelog = CHANGELOG.replace("## 1.1.0", `## 1.2.0\n\n${NEW}\n\n## 1.1.0`);
    await commit("Bump by hand", { VERSION: "1.2.0\n", "CHANGELOG.md": changelog });
    const [left = "", tag = "", ...others] = problems();
    expect(left).toMatch(/not in a release\. A release moves every entry.*left changes\/a\.md/u);
    expect(tag).toMatch(/not in a release\. No tag v1\.2\.0/u);
    expect(others).toEqual([]);
  });

  it("lets a later entry repair a missing one by its full hash, also once released", async () => {
    const { commit, release, problems } = await mainWithEntry();
    const sha = await commit("Change query shape", { [SHAPES_FILE]: '{"query.run":"b"}\n' });
    await commit("Short reference", { [ENTRY]: `${repair(sha.slice(0, 12))}\n` });
    expect(problems()).toHaveLength(1);
    await commit("Log the missing change", { [ENTRY]: `${repair(sha)}\n` });
    expect(problems()).toEqual([]);
    // A manual release does not advance the last successful push.
    await release("1.2.0", repair(sha));
    expect(problems()).toEqual([]);
  });

  it("holds commits from before changes/ to an entry in CHANGELOG.md", async () => {
    const { run, commit } = await mainWithEntry();
    const none = { "changes/README.md": undefined, [ENTRY]: undefined };
    const old = await commit("Before", { ...none, "CHANGELOG.md": `${CHANGELOG}\n` });
    await commit("Logged", { [SHAPES_FILE]: '{"a":"b"}\n', "CHANGELOG.md": UNRELEASED });
    const released = UNRELEASED.replace("## Unreleased", "## Unreleased\n\n## 1.2.0");
    await commit("Release v1.2.0", { VERSION: "1.2.0\n", "CHANGELOG.md": released });
    run(["tag", "--annotate", "v1.2.0", "--message=Dipper 1.2.0"]);
    const unlogged = await commit("Unlogged", { [SHAPES_FILE]: '{"a":"c"}\n' });
    await commit("Move entries", { "changes/README.md": "How.\n", [ENTRY]: NEW });
    const [only = "", ...others] = mergedChangelogProblems(run, old);
    expect(only).toContain(`${unlogged.slice(0, 12)}: ${SHAPES_FILE} changed`);
    expect(others).toEqual([]);
  });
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
