// Dipper uses only what Dipper Connectors publishes, so it doesn't read, run, or import anything under
// connectors/. Import rules miss paths built from parts, Compose files, and shell scripts, so this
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

/** Not a use of Dipper Connectors' folder: a link to it on GitHub, a client's settings, and a path left out with `!`. */
const NOT_THE_FOLDER = String.raw`(?<!ask-dipper\/dipper\/(?:blob|tree)\/main\/|clients\/[^/\s]+\/|!:?)`;

const PATTERNS: readonly RegExp[] = [
  // A path: connectors/contract.json, or a path that ends at the folder, such as ../connectors.
  new RegExp(String.raw`(?<![\w.~$-])${NOT_THE_FOLDER}connectors\/`, "g"),
  new RegExp(String.raw`(?<=\/)${NOT_THE_FOLDER}connectors(?![\w/-]|\.\w)`, "g"),
  // One part of a path: join(ROOT, "connectors"), or in Python ROOT / "connectors".
  /(?<=[,(/]\s*)(["'`])connectors\1|(["'`])connectors\2(?=\s*,)/g,
  // The folder a command or a build runs in.
  /(?:\bcd|-C|--(?:project|directory)|\b(?:cwd|context|build|path|working-directory):)[\s=]+["']?connectors(?![\w./-])/g,
  // The folder copied into an image.
  /^[ \t]*(?:COPY|ADD)[ \t](?:.*[ \t])?connectors(?=[ \t]+\S)/gm,
  // A name for the folder: const FOLDER = "connectors"; or in a shell, folder=connectors.
  /^[ \t]*(?:(?:export|readonly|local|const|let)[ \t]+)*\w+[ \t]*=[ \t]*(["'`]?)connectors\1[ \t]*(?=[;#]|$)/gm,
  // A shell variable that holds the folder.
  /\$(?:connectors\b|\{connectors\})/g,
  // Python modules inside Dipper Connectors' images.
  /\banalytics_(?:ingestion|transformations|client_config)\b/g,
  /\btests\.history_trim_fixture\b/g,
];

/** In a .dockerignore only `!` lets files in, so its other lines keep Dipper Connectors out. */
const LET_IN = [/^!(?:.*\/)?connectors(?:\/.*)?$/gm];

/** Counts the places where one file's text reaches into Dipper Connectors. */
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
          `${file} reaches into Dipper Connectors ${String(count)} times, but boundary-allowances.json ` +
          `allows ${String(allowed)}. Use what Dipper Connectors publishes instead. Raising the ` +
          "allowance needs the user's approval.",
      ),
  });
}
