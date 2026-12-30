// How a term was written before notes held them: one Markdown file each in the client repo's terms
// folder. Only the import of them reads it (history.ts).
import Type from "typebox";
import { Value } from "typebox/value";
import { readDocument } from "../markdown.ts";
import type { Checked } from "../parse.ts";
import { DeliveryFields, DocumentFields } from "../schema/document.ts";
import { strict } from "../strict.ts";
import { MAX_DEFINITION, TermId, type Term } from "./term.ts";

export const TERMS_DIR = "terms";
/** Where a still older Dipper kept every term. */
export const OLD_TERMS_FILE = "terms.yml";

/** The term's path in the client repo. */
export const termFile = (id: string): string => `${TERMS_DIR}/${id}.md`;

const TermHeader = Type.Object(
  { type: Type.Literal("term"), ...DocumentFields, ...DeliveryFields },
  strict,
);

/** Reads one term's file. Its id is the file's name, and its definition is the body. */
export function checkTerm(id: string, text: string): Checked<Term> {
  const named: boolean = Value.Check(TermId, id);
  if (!named) {
    return {
      problems: [
        `${id} isn't a term id. Use lowercase letters, digits, and underscores, such as wholesale_account.`,
      ],
    };
  }
  const read = readDocument(TermHeader, text);
  if ("problems" in read) {
    return read;
  }
  const { type: _type, ...fields } = read.value.header;
  const description = definitionIn(read.value.body);
  if (description === "") {
    return { problems: ["Say what the term means under its front matter."] };
  }
  if (fields.alwaysFor !== undefined && fields.activation !== "always") {
    return { problems: ["alwaysFor needs activation: always. Add that, or take alwaysFor out."] };
  }
  return description.length > MAX_DEFINITION
    ? { problems: [`Keep the definition to ${MAX_DEFINITION.toLocaleString("en-US")} characters.`] }
    : { value: { id, ...fields, description } };
}

/** The body without the blank lines around it. Its first line keeps its indent. */
export const definitionIn = (body: string): string =>
  body.replace(/^(?:[ \t]*\r?\n)+/u, "").trimEnd();
