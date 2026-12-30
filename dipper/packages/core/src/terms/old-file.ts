// terms.yml, where an older Dipper kept every term, read to convert it (terms/upgrade.ts) and to
// show a term's history from before that. Nothing else reads it.
import Type from "typebox";
import { isMap, isScalar, parseDocument, type Document } from "yaml";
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

export interface OldTerm {
  readonly term: Term;
  /** What a person wrote above it, without the #. */
  readonly comment?: string;
}

/** The terms in the text, each word as it was apart from the space around it. */
export function oldTerms(text: string): Checked<OldTerm[]> {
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
  const comments = commentsIn(doc);
  return {
    value: Object.entries(checked.value).map(([id, { title, aliases, description }]) => {
      const names = [...new Set(aliases?.map(tidy))].filter((name) => name !== "");
      const comment = comments.get(id);
      return {
        term: {
          id,
          title: tidy(title),
          ...(names.length === 0 ? {} : { aliases: names }),
          description: definitionIn(description),
        },
        ...(comment === undefined ? {} : { comment }),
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

/** The comment above each term. The file's own, at its top, goes with the first one. */
function commentsIn(doc: Document): ReadonlyMap<string, string> {
  const items = isMap(doc.contents) ? doc.contents.items : [];
  return new Map(
    items.flatMap(({ key }, at) => {
      if (!isScalar(key)) {
        return [];
      }
      const file = at === 0 ? [doc.commentBefore, doc.contents?.commentBefore] : [];
      const lines = [...file, key.commentBefore].filter((each) => typeof each === "string");
      return lines.length === 0 ? [] : [[String(key.value), lines.join("\n")] as const];
    }),
  );
}
