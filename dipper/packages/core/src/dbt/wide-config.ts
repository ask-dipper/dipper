// Config that reaches past a model's own build: who else may read its table, and which database
// or catalog it is built in. A check's build would already use it on the live warehouse, before
// anyone approves, so a draft can't add or change it. What a published model sets already stays.
import Type from "typebox";
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import { CommandError } from "../errors.ts";
import type { StoredDbtDraft } from "./draft.ts";
import { isDbtEditDraft } from "./edit-draft.ts";
import { publishedModelFiles } from "./edit-files.ts";
import { readExpression } from "./jinja.ts";
import { stripComments } from "./sql.ts";

const WIDE = new Set(["grants", "database", "catalog"]);

/** One setting, and its value as text to compare. */
interface Setting {
  readonly key: string;
  readonly value: string;
}

const Fields = Type.Record(Type.String(), Type.Unknown());
const Models = Type.Object({ models: Type.Array(Fields) });

/** What the SQL's config() calls set of it. */
function inSql(sql: string): Setting[] {
  return [...stripComments(sql).matchAll(/\{\{-?([\s\S]*?)-?\}\}/g)].flatMap(([, inner = ""]) => {
    const read = readExpression(inner.trim());
    return "settings" in read ? read.settings.filter(({ key }) => WIDE.has(key)) : [];
  });
}

/** What a YAML value sets of it: only under a config key, since meta may use the same words. */
function inValue(value: unknown): Setting[] {
  if (Array.isArray(value)) {
    return value.flatMap((each: unknown) => inValue(each));
  }
  if (!Value.Check(Fields, value)) {
    return [];
  }
  const config = Value.Check(Fields, value["config"]) ? value["config"] : {};
  const set = Object.entries(config)
    .map(([key, inner]) => ({ key: key.replace(/^\+/, ""), value: JSON.stringify(inner) }))
    .filter(({ key }) => WIDE.has(key));
  const inner = Object.entries(value).filter(([key]) => key !== "meta");
  return [...set, ...inner.flatMap(([, each]) => inValue(each))];
}

function inYaml(model: string, text: string | undefined): Setting[] {
  const value: unknown = parseDocument(text ?? "", { merge: true }).toJS();
  return Value.Check(Models, value)
    ? inValue(value.models.filter(({ name }) => name === model))
    : [];
}

/** Refuses a model's draft that sets config its published files don't, naming the keys. */
export async function mustNotWiden(repoDir: string, draft: StoredDbtDraft): Promise<void> {
  const { model, sql } = draft;
  const published = await publishedModelFiles(repoDir, model);
  const had = [...inSql(published?.sql ?? ""), ...inYaml(model, published?.yaml)];
  const now = [...inSql(sql), ...(isDbtEditDraft(draft) ? inYaml(model, draft.yaml) : [])];
  const added = now.filter(
    ({ key, value }) => !had.some((each) => each.key === key && each.value === value),
  );
  if (added.length > 0) {
    const keys = [...new Set(added.map(({ key }) => key))].join(", ");
    throw new CommandError(
      "invalid_input",
      `The draft of ${model} sets config ${keys}. A draft can't add or change grants, a database, or a catalog, since a check would already use them on the live warehouse.`,
    );
  }
}
