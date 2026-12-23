// Dipper uses only what Pipelines publishes, so it doesn't read, run, or import anything under
// pipelines/. Import rules miss paths built from parts, Compose files, and shell scripts, so this
// scans the text of every file, Dipper's hooks and workflows at the root included.
// boundary-allowances.json lists how many times each file still does, or names the folder to keep
// a check out of it. The numbers only go down: after removing one, run `pnpm fix`.
import { compareCounts, runRatchet } from "./ratchet.ts";

// This file names the patterns, docs may name a path, recorded test data may use the word, the
// checks' tests make up paths, and these settings only list what to leave out.
const SKIPPED = new RegExp(
  [
    String.raw`^scripts/checks/boundary\.ts$`,
    String.raw`\.mdx?$`,
    String.raw`(?:^|/)fixtures/.*\.(?:csv|jsonl?|ya?ml)$`,
    String.raw`^scripts/checks/[^/]+\.test\.ts$`,
    String.raw`^(?:\.prettierignore|\.remarkignore|\.\./\.gitleaks\.toml)$`,
  ].join("|"),
);

/** Not a use of Pipelines' folder: a link to it on GitHub, a client's settings, and a path left out with `!`. */
const NOT_THE_FOLDER = String.raw`(?<!ask-dipper\/dipper\/(?:blob|tree)\/main\/|clients\/[^/\s]+\/|!:?)`;

const PATTERNS: readonly RegExp[] = [
  // A path: pipelines/contract.json, or a path that ends at the folder, such as ../pipelines.
  new RegExp(String.raw`(?<![\w.~$-])${NOT_THE_FOLDER}pipelines\/`, "g"),
  new RegExp(String.raw`(?<=\/)${NOT_THE_FOLDER}pipelines(?![\w/-]|\.\w)`, "g"),
  // One part of a path: join(ROOT, "pipelines"), or in Python ROOT / "pipelines".
  /(?<=[,(/]\s*)(["'`])pipelines\1|(["'`])pipelines\2(?=\s*,)/g,
  // The folder a command or a build runs in.
  /(?:\bcd|-C|--(?:project|directory)|\b(?:cwd|context|build|path|working-directory):)[\s=]+["']?pipelines(?![\w./-])/g,
  // The folder copied into an image.
  /^[ \t]*(?:COPY|ADD)[ \t](?:.*[ \t])?pipelines(?=[ \t]+\S)/gm,
  // A name for the folder: const FOLDER = "pipelines"; or in a shell, folder=pipelines.
  /^[ \t]*(?:(?:export|readonly|local|const|let)[ \t]+)*\w+[ \t]*=[ \t]*(["'`]?)pipelines\1[ \t]*(?=[;#]|$)/gm,
  // A shell variable that holds the folder.
  /\$(?:pipelines\b|\{pipelines\})/g,
  // Python modules inside Pipelines' images.
  /\banalytics_(?:ingestion|transformations|client_config)\b/g,
  /\btests\.history_trim_fixture\b/g,
];

/** In a .dockerignore only `!` lets files in, so its other lines keep Pipelines out. */
const LET_IN = [/^!(?:.*\/)?pipelines(?:\/.*)?$/gm];

/** Counts the places where one file's text reaches into Pipelines. */
export function countReaches(text: string, file: string): number {
  const patterns = file.endsWith(".dockerignore") ? LET_IN : PATTERNS;
  return patterns.reduce((total, pattern) => total + (text.match(pattern)?.length ?? 0), 0);
}

/** Whether the check reads this file. */
export function scanned(file: string): boolean {
  return !SKIPPED.test(file);
}

if (import.meta.main) {
  runRatchet({
    check: "boundary",
    allowances: "boundary-allowances.json",
    scanned,
    count: countReaches,
    compare: (counts, allowances) =>
      compareCounts(
        counts,
        allowances,
        (file, count, allowed) =>
          `${file} reaches into Pipelines ${String(count)} times, but boundary-allowances.json ` +
          `allows ${String(allowed)}. Use what Pipelines publishes instead. Raising the ` +
          "allowance needs the user's approval.",
      ),
  });
}
