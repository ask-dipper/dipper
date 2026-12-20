// What the dbt project names as sources, with the tables each source declares.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parseDbtFile } from "./declarations.ts";

const Sources = Type.Object({
  sources: Type.Array(
    Type.Object({
      name: Type.String(),
      tables: Type.Optional(Type.Array(Type.Object({ name: Type.String() }))),
    }),
  ),
});

/** The dbt sources the project's YAML declares, each with its tables. */
export async function declaredSources(
  repoDir: string,
  files: readonly string[],
): Promise<{ name: string; tables: string[] }[]> {
  const yaml = files.filter((file) => /\.ya?ml$/.test(file));
  const read = await Promise.all(
    yaml.map(async (file) => {
      const value = parseDbtFile(await readFile(join(repoDir, file), "utf8"));
      return Value.Check(Sources, value) ? value.sources : [];
    }),
  );
  return read.flat().map(({ name, tables = [] }) => ({ name, tables: tables.map((t) => t.name) }));
}
