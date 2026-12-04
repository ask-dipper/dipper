// The files a dbt model's remove changes (concept/data-stack.md#changing-dbt-models): its SQL file
// goes, and so does its entry in the YAML that describes it, or the whole YAML file when it
// described nothing else.
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { parseDocument, YAMLMap, YAMLSeq } from "yaml";
import { CommandError } from "../errors.ts";
import { projectFiles, readMarts } from "../marts/dbt.ts";
import { printYaml } from "../repo/yaml-print.ts";
import type { Entry } from "./files.ts";

/** One file a remove changes: its new text, or undefined when it goes. */
interface Removed {
  readonly file: string;
  readonly text: string | undefined;
}

/**
 * The YAML without the entry by this name in its list of models, snapshots, or seeds, or undefined
 * when nothing else is left in it.
 */
export function withoutEntry(
  file: string,
  text: string,
  { list, name }: { readonly list: Entry["list"]; readonly name: string },
): string | undefined {
  const doc = parseDocument(text);
  const items = doc.get(list);
  if (doc.errors.length > 0 || !(items instanceof YAMLSeq)) {
    throw new CommandError("invalid_file", `${file} isn't YAML Dipper can read.`);
  }
  items.items = items.items.filter(
    (item) => !(item instanceof YAMLMap && item.get("name") === name),
  );
  const keys = doc.contents instanceof YAMLMap ? doc.contents.items.length : 0;
  const onlyVersion = keys === 2 && doc.has("version");
  return items.items.length === 0 && (keys === 1 || onlyVersion) ? undefined : printYaml(doc);
}

/** The files removing the model changes. Throws not_found when the project has no such model. */
export async function removalFiles(repoDir: string, model: string): Promise<Removed[]> {
  const [marts, { files }] = await Promise.all([readMarts(repoDir), projectFiles(repoDir)]);
  const sqlFile = files.find((file) => basename(file) === `${model}.sql`);
  if (sqlFile === undefined) {
    throw new CommandError(
      "not_found",
      `The dbt project has no model named ${model}. See the models with mart.list.`,
    );
  }
  const yamlFile = marts.find(({ name }) => name === model)?.file ?? "";
  if (!/\.ya?ml$/.test(yamlFile)) {
    return [{ file: sqlFile, text: undefined }];
  }
  const text = await readFile(join(repoDir, yamlFile), "utf8");
  return [
    { file: sqlFile, text: undefined },
    { file: yamlFile, text: withoutEntry(yamlFile, text, { list: "models", name: model }) },
  ];
}
