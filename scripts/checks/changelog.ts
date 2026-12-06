// `pnpm check:changelog`: CHANGELOG.md keeps up with what a client or a script would notice
// (docs/release-policy.md). Since main, or in CI since the last push that passed:
// - a change to VERSION has its section, the newest, under an empty "## Unreleased";
// - a change to a command's shape, or to the files `pnpm client:new` writes, changes CHANGELOG.md.
// A command's shape is its role, effects, and input and output schemas without their wording. The
// full shapes run to megabytes, so packages/core/command-shapes.json keeps a fingerprint of each,
// and this check refuses a stale one. `--write` writes it again.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { report, ROOT } from "./files.ts";
import { changedSinceBase } from "./py-test.ts";

/** The fingerprint of each command's shape, by name. */
export const SHAPES_FILE = "packages/core/command-shapes.json";
/** Files whose change a CHANGELOG.md entry must describe. */
const WATCHED = [SHAPES_FILE, "scripts/client-new/files.ts"];
/** Schema keys that only word a schema, and leave its shape alone. */
const WORDING = new Set(["description", "title", "examples", "$comment"]);
/** Schema keys whose values are maps of names to schemas, not schemas. */
const NAMED = new Set(["properties", "patternProperties", "$defs", "definitions"]);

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
export function versionProblems(version: string, changelog: string): string[] {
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

/** The schema without its wording, with its keys in order, so only a change of shape changes it. */
function shape(value: unknown, named = false): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => shape(item));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const kept = Object.entries(value)
    .filter(([key]) => named || !WORDING.has(key))
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, item]) => [key, named ? shape(item) : shape(item, NAMED.has(key))]);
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
}

/** A 16-character fingerprint of each command's shape, by name in order. */
export function commandShapes(commands: readonly Shaped[]): Record<string, string> {
  const fingerprints = commands.map(
    ({ name, role, effects, input, output, toolInput }): [string, string] => {
      const text = JSON.stringify(shape({ role, effects, input, output, toolInput }));
      return [name, createHash("sha256").update(text).digest("hex").slice(0, 16)];
    },
  );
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

async function main(write: boolean): Promise<void> {
  const { commands } = await import("@dipper/core");
  const shapes = commandShapes(commands);
  const path = resolve(ROOT, SHAPES_FILE);
  if (write) {
    writeFileSync(path, fileText(shapes));
  }
  const read = (file: string) => readFileSync(resolve(ROOT, file), "utf8");
  report("check:changelog", [
    ...shapesProblems(existsSync(path) ? read(SHAPES_FILE) : undefined, shapes),
    ...changelogRuleProblems({
      changed: changedSinceBase(),
      version: read("VERSION").trim(),
      changelog: read("CHANGELOG.md"),
    }),
  ]);
}

if (import.meta.main) {
  await main(process.argv.includes("--write"));
}
