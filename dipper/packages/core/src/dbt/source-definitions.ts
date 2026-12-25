// What the dbt project names as sources, with the tables each source declares.
import Type from "typebox";
import { Value } from "typebox/value";
import { fileTexts, YAML } from "../marts/dbt.ts";
import { parseDbtFile } from "../marts/declarations.ts";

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
  const sources = (await fileTexts(repoDir, files, YAML)).flatMap(({ text }) => {
    const value = parseDbtFile(text);
    return Value.Check(Sources, value) ? value.sources : [];
  });
  return sources.map(({ name, tables = [] }) => ({ name, tables: tables.map((t) => t.name) }));
}
