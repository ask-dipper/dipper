// Run by the commit hook. Data files and large files stay out of git: a lake file committed
// while debugging a load would put customers' personal data in history for good.
import { git, report } from "./files.ts";

const DATA = /\.(?:parquet|duckdb|wal|db|sqlite3?|csv|tsv|xlsx?|arrow|feather|avro|orc)$/i;
// Small, made-up test data may use data formats here.
const FIXTURES = /^(?:dipper|connectors\/packages\/[^/]+\/tests)\/fixtures\//;
const LOCKFILE = /^dipper\/pnpm-lock\.yaml$|(?:^|\/)uv\.lock$/;
const MAX_BYTES = 500 * 1024;

interface Staged {
  readonly path: string;
  readonly bytes: number;
}

/** Describes every staged file that may not be committed. */
export function stagedProblems(files: readonly Staged[]): string[] {
  const problems: string[] = [];
  for (const { path, bytes } of files) {
    if (DATA.test(path) && !FIXTURES.test(path)) {
      problems.push(`${path} is a data file. Keep data out of git; test data goes in fixtures/.`);
    }
    if (bytes > MAX_BYTES && !LOCKFILE.test(path)) {
      problems.push(`${path} is ${String(Math.ceil(bytes / 1024))} KB. The limit is 500 KB.`);
    }
  }
  return problems;
}

if (import.meta.main) {
  const paths = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]).split("\0");
  const staged = paths
    .filter((path) => path !== "")
    .map((path) => ({ path, bytes: Number(git(["cat-file", "-s", `:${path}`])) }));
  report("staged-files", stagedProblems(staged));
}
