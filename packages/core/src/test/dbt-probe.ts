// A dbt project of its own over a DuckDB file, for stack tests that build with real dbt, so Acme's
// lake, which Cube holds open, doesn't change.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { DraftFile } from "../model/cube-draft.ts";

const run = promisify(execFile);

/** dbt and DuckDB from the repo's Python environment. */
const uv = async (args: readonly string[], cwd: string) =>
  run("uv", ["run", "--project", process.cwd(), "--locked", "--group", "acme", ...args], { cwd });

const PROJECT = `name: probe
version: "1.0.0"
config-version: 2
profile: probe
models:
  probe:
    +materialized: table
`;

interface DbtProbe {
  readonly repoDir: string;
  readonly write: (files: readonly DraftFile[]) => Promise<void>;
  readonly build: (vars?: Readonly<Record<string, string>>) => Promise<void>;
  /** What a Python script prints as JSON, given the database's path as its argument. */
  readonly query: (script: string) => Promise<unknown>;
}

/** A client repo with these files in the models folder of a dbt project under transform/. */
export async function dbtProbe(models: Readonly<Record<string, string>>): Promise<DbtProbe> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-dbt-probe-"));
  const database = join(repoDir, "probe.duckdb");
  const project = join(repoDir, "transform");
  const write = async (files: readonly DraftFile[]) => {
    for (const { file, text } of files) {
      await mkdir(dirname(join(repoDir, file)), { recursive: true });
      await writeFile(join(repoDir, file), text);
    }
  };
  await write([
    { file: "transform/dbt_project.yml", text: PROJECT },
    {
      file: "transform/profiles.yml",
      text: `probe:\n  target: dev\n  outputs:\n    dev:\n      type: duckdb\n      path: "${database}"\n      threads: 1\n`,
    },
    ...Object.entries(models).map(([name, text]) => ({ file: `transform/models/${name}`, text })),
  ]);
  return {
    repoDir,
    write,
    build: async (vars = {}) => {
      const folders = ["--project-dir", project, "--profiles-dir", project];
      await uv(["dbt", "build", "--quiet", ...folders, "--vars", JSON.stringify(vars)], project);
    },
    query: async (script) => {
      const { stdout } = await uv(["python", "-c", script, database], project);
      const printed: unknown = JSON.parse(stdout);
      return printed;
    },
  };
}
