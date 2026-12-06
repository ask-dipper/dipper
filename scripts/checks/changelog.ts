// `pnpm check:changelog`: CHANGELOG.md keeps up with what a client or a script would notice
// (docs/release-policy.md). Since main, or in CI since the last push that passed:
// - a change to VERSION has its section, the newest, under an empty "## Unreleased", in the commit
//   that changed it;
// - a change to a command's shape, or to the files `pnpm client:new` writes, changes CHANGELOG.md.
// A command's shape is its role, effects, and input and output schemas without their wording. The
// full shapes run to megabytes, so packages/core/command-shapes.json keeps a fingerprint of each,
// and this check refuses a stale one. `--write` writes it again.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { git, report, ROOT } from "./files.ts";
import { baseCommit, changedSinceBase, pushedFrom } from "./py-test.ts";

/** The fingerprint of each command's shape, by name. */
export const SHAPES_FILE = "packages/core/command-shapes.json";
/** Files whose change a CHANGELOG.md entry must describe. */
const WATCHED = [SHAPES_FILE, "scripts/client-new/files.ts"];
/** Schema keys that only word a schema, and leave its shape alone. */
const WORDING = new Set(["description", "title", "examples", "$comment"]);
/** Schema keys whose values are maps of names to schemas, not schemas. */
const NAMED = new Set(["properties", "patternProperties", "$defs", "definitions"]);
/** Schema keys whose values are data a schema accepts or fills in, kept word for word. */
const DATA = new Set(["const", "enum", "default"]);

/** Each "## " heading of a changelog and the text under it, in order. */
export function sections(changelog: string): { heading: string; body: string }[] {
  return changelog
    .split(/^## /mu)
    .slice(1)
    .map((part) => {
      const end = part.indexOf("\n");
      const heading = (end === -1 ? part : part.slice(0, end)).trim();
      return { heading, body: end === -1 ? "" : part.slice(end + 1).trim() };
    });
}

/** Why the changelog isn't ready to release this version: its newest section, under an empty Unreleased. */
const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

/** The version a VERSION file names: its text without line ends, as `pnpm client:restart` reads it. */
export function readVersion(text: string): string {
  return text.replace(/\n+$/u, "");
}

export function versionProblems(version: string, changelog: string): string[] {
  if (!SEMVER.test(version)) {
    return [`VERSION is ${version}, not MAJOR.MINOR.PATCH.`];
  }
  const all = sections(changelog);
  const [unreleased, newest] = all;
  if (unreleased?.heading !== "Unreleased") {
    return ['CHANGELOG.md starts with "## Unreleased", above every version.'];
  }
  const problems: string[] = [];
  if (unreleased.body !== "") {
    problems.push(
      '"## Unreleased" has entries. A release commit leaves it empty: move them under the version.',
    );
  }
  if (!all.some((section) => section.heading === version)) {
    problems.push(`CHANGELOG.md has no "## ${version}" section.`);
  } else if (newest?.heading !== version) {
    problems.push(`"## ${version}" is not the newest section, right under "## Unreleased".`);
  } else if (newest.body === "") {
    problems.push(`"## ${version}" lists no changes.`);
  }
  return problems;
}

/** What the rules compare: the paths changed since the base, or undefined with no base. */
interface Changes {
  readonly changed: readonly string[] | undefined;
  readonly version: string;
  readonly changelog: string;
}

/** Why the changes need more in CHANGELOG.md. */
export function changelogRuleProblems({ changed, version, changelog }: Changes): string[] {
  if (changed === undefined) {
    return [];
  }
  const problems = changed.includes("VERSION")
    ? versionProblems(version, changelog).map(
        (problem) => `VERSION changed to ${version}. ${problem}`,
      )
    : [];
  if (!changed.includes("CHANGELOG.md")) {
    for (const path of WATCHED.filter((watched) => changed.includes(watched))) {
      problems.push(
        `${path} changed, so a command's shape or a new client's repo did. Add an entry under ` +
          '"## Unreleased" in CHANGELOG.md, naming its upgrade step or saying there is none.',
      );
    }
  }
  return problems;
}

/** How `shape` reads a value: as a schema, a map of names to schemas, or data. */
type Reading = "schema" | "named" | "data";

function readingOf(key: string): Reading {
  if (DATA.has(key)) {
    return "data";
  }
  return NAMED.has(key) ? "named" : "schema";
}

/**
 * The schema without its wording, with its keys in order, so only a change of shape changes it.
 * Data, such as a `const`, keeps every word.
 */
function shape(value: unknown, reading: Reading = "schema"): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => shape(item, reading === "data" ? "data" : "schema"));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const kept = Object.entries(value)
    .filter(([key]) => reading !== "schema" || !WORDING.has(key))
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, item]) => {
      const next = reading === "named" ? "schema" : reading;
      return [key, shape(item, next === "schema" ? readingOf(key) : next)];
    });
  return Object.fromEntries(kept);
}

/** What a command's shape is read from. */
interface Shaped {
  readonly name: string;
  readonly role: unknown;
  readonly effects: unknown;
  readonly input: unknown;
  readonly output: unknown;
  readonly toolInput?: unknown;
  readonly mcp?: unknown;
  readonly agent?: unknown;
  readonly chatOnly?: unknown;
  readonly webSession?: unknown;
  readonly support?: unknown;
  readonly admin?: unknown;
  readonly orSupport?: unknown;
  readonly orAdmin?: unknown;
  readonly starts?: unknown;
}

/** What makes up a command's shape: its schemas, and where and by whom it runs. */
function shapeOf(command: Shaped): unknown {
  const kept = Object.entries(command).filter(([key]) => SHAPED_KEYS.has(key));
  return shape(Object.fromEntries(kept));
}

const SHAPED_KEYS = new Set([
  "role",
  "effects",
  "input",
  "output",
  "toolInput",
  "mcp",
  "agent",
  "chatOnly",
  "webSession",
  "support",
  "admin",
  "orSupport",
  "orAdmin",
  "starts",
]);

/**
 * An 8-character fingerprint of each command's shape, by name in order. Longer ones beside a name
 * such as token.create look like a key to the secret scan.
 */
export function commandShapes(commands: readonly Shaped[]): Record<string, string> {
  const fingerprints = commands.map((command): [string, string] => {
    const text = JSON.stringify(shapeOf(command));
    return [command.name, createHash("sha256").update(text).digest("hex").slice(0, 8)];
  });
  return Object.fromEntries(fingerprints.toSorted(([a], [b]) => (a < b ? -1 : 1)));
}

const fileText = (shapes: Readonly<Record<string, string>>) =>
  `${JSON.stringify(shapes, null, 2)}\n`;

/** Why the shapes file doesn't match the registry: missing, or stale for some commands. */
export function shapesProblems(
  text: string | undefined,
  shapes: Readonly<Record<string, string>>,
): string[] {
  const fix = "Run pnpm check:changelog --write, and add a CHANGELOG.md entry for the change.";
  if (text === undefined) {
    return [`${SHAPES_FILE} is missing. ${fix}`];
  }
  if (text === fileText(shapes)) {
    return [];
  }
  const parsed: unknown = JSON.parse(text);
  const old = new Map(Object.entries(typeof parsed === "object" && parsed !== null ? parsed : {}));
  const names = new Set([...old.keys(), ...Object.keys(shapes)]);
  const differ = [...names].filter((name) => old.get(name) !== shapes[name]).toSorted();
  return [`${SHAPES_FILE} is out of date for ${differ.join(", ") || "its layout"}. ${fix}`];
}

/** Runs git and returns what it prints. */
type Git = (args: readonly string[]) => string;

/**
 * The commit since `base` that last changed VERSION, where its changelog is checked, so entries
 * added under "## Unreleased" after a release pass. Undefined when VERSION has an uncommitted
 * change, which is read from the files, or no commit since `base` changed it.
 */
export function releaseCommit(run: Git, base: string): string | undefined {
  if (run(["status", "--porcelain", "--", "VERSION"]).trim() !== "") {
    return undefined;
  }
  const commit = run(["log", "-1", "--format=%H", `${base}..HEAD`, "--", "VERSION"]).trim();
  return commit === "" ? undefined : commit;
}

/** Checks each first-parent change included in a push to main against that change's parent. */
export function mergedChangelogProblems(run: Git, base: string): string[] {
  const commits = run(["rev-list", "--first-parent", "--reverse", `${base}..HEAD`])
    .trim()
    .split("\n")
    .filter(Boolean);
  return commits.flatMap((commit) => {
    const changed = run([
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      `${commit}^1`,
      commit,
      "--",
      ...WATCHED,
      "VERSION",
      "CHANGELOG.md",
    ]).split("\0");
    const release = changed.includes("VERSION");
    const version = release ? readVersion(run(["show", `${commit}:VERSION`])) : "";
    const changelog = release ? run(["show", `${commit}:CHANGELOG.md`]) : "";
    return changelogRuleProblems({ changed, version, changelog }).map(
      (problem) => `${commit.slice(0, 12)}: ${problem}`,
    );
  });
}

/** VERSION and CHANGELOG.md as the release commit had them, or as the files have them. */
function releaseState(): { version: string; changelog: string } {
  const read = (file: string) => readFileSync(resolve(ROOT, file), "utf8");
  const run: Git = (args) => git(args, { quiet: true });
  const base = baseCommit();
  const commit = base === undefined ? undefined : releaseCommit(run, base);
  if (commit === undefined) {
    return { version: readVersion(read("VERSION")), changelog: read("CHANGELOG.md") };
  }
  return {
    version: readVersion(run(["show", `${commit}:VERSION`])),
    changelog: run(["show", `${commit}:CHANGELOG.md`]),
  };
}

async function main(write: boolean): Promise<void> {
  const { commands } = await import("@dipper/core");
  const shapes = commandShapes(commands);
  const path = resolve(ROOT, SHAPES_FILE);
  if (write) {
    writeFileSync(path, fileText(shapes));
  }
  const text = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  const pushed = pushedFrom();
  const problems =
    pushed === undefined
      ? changelogRuleProblems({ changed: changedSinceBase(), ...releaseState() })
      : mergedChangelogProblems((args) => git(args, { quiet: true }), pushed);
  report("check:changelog", [...shapesProblems(text, shapes), ...problems]);
}

if (import.meta.main) {
  await main(process.argv.includes("--write"));
}
