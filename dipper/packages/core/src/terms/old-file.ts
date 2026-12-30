// terms.yml, where a still older Dipper kept every term, read only to import them (history.ts).
import Type from "typebox";
import { parseDocument, type Document } from "yaml";
import { checkRead, type Checked } from "../parse.ts";
import { strict } from "../strict.ts";
import { definitionIn } from "./file.ts";
import type { Term } from "./term.ts";

const OldTerms = Type.Record(
  Type.String(),
  Type.Object(
    {
      title: Type.String({ minLength: 1 }),
      aliases: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
      description: Type.String({ minLength: 1 }),
    },
    strict,
  ),
);

/** The terms in the text, each word as it was apart from the space around it. */
export function oldTerms(text: string): Checked<Term[]> {
  const doc = parseDocument(text);
  const [error] = doc.errors;
  if (error !== undefined) {
    // The code alone: the message quotes the file.
    return { problems: [`It isn't valid YAML (${error.code}).`] };
  }
  const checked = checkRead(OldTerms, valueOf(doc), {});
  if ("problems" in checked) {
    return checked;
  }
  return {
    value: Object.entries(checked.value).map(([id, { title, aliases, description }]) => {
      const names = [...new Set(aliases?.map(tidy))].filter((name) => name !== "");
      return {
        id,
        title: tidy(title),
        ...(names.length === 0 ? {} : { aliases: names }),
        description: definitionIn(description),
      };
    }),
  };
}

function valueOf(doc: Document): Checked<unknown> {
  try {
    return { value: doc.toJS() };
  } catch {
    return { problems: ["Write out its YAML aliases in full."] };
  }
}

const tidy = (name: string): string => name.trim();
