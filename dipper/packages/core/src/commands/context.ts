// The same selection drives the model's starting text and What Dipper knows.
// Previewing another person can only narrow what the caller can read.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { findPerson } from "../access/access.ts";
import { matchesAudience } from "../access/audience.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { ContextAlways, ContextDocument } from "../chat/context-documents.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { maskContacts } from "../privacy/mask.ts";
import { strict } from "../strict.ts";
import { maskForModel } from "../surface.ts";
import { rendered } from "./context-grep.ts";
import { excerpt, listingOf } from "./context-page.ts";
import { documentsFor } from "./context-read.ts";

const Preview = Type.Object(
  {
    as: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 320,
        description: "Preview this person's starting documents by email. Admins only.",
      }),
    ),
    full: Type.Optional(
      Type.Boolean({ description: "Include the full Markdown Dipper starts with." }),
    ),
    shared: Type.Optional(
      Type.Boolean({ description: "Limit to public documents as for a shared conversation." }),
    ),
    maskContacts: Type.Optional(
      Type.Boolean({ description: "Hide contacts even when allowed to see them." }),
    ),
  },
  strict,
);
type Preview = Static<typeof Preview>;

function publicDocument(doc: ContextDocument) {
  return (
    !doc.audience &&
    !doc.alwaysFor &&
    !doc.event?.access &&
    doc.subjects.every((ref) => ref.kind === "workspace" || doc.type === "event")
  );
}

async function included(viewer: Context, options: Preview) {
  const { documents, unavailable } = await documentsFor(viewer, { always: true });
  const shared = options.shared === true || viewer.origin?.shared === true;
  const mask = options.maskContacts === true || shared ? maskContacts : await maskForModel(viewer);
  const visible = documents.filter(
    (doc) => doc.activation === "always" && (!shared || publicDocument(doc)),
  );
  const selected = visible.map((doc) => Value.Parse(ContextDocument, mask(doc)));
  return { selected, unavailable };
}

async function forTarget(viewer: Context, options: Preview, readable: ContextDocument[]) {
  if (options.as === undefined) {
    return readable.filter((doc) => matchesAudience(viewer.person, doc.alwaysFor));
  }
  const person = findPerson(await readAccessFile(viewer.repoDir), options.as);
  const target = await currentViewer({ ...viewer, person, principalId: undefined });
  const other = await included(target, options);
  const allowed = new Map(readable.map((doc) => [doc.id, doc.revision]));
  const mask = await maskForModel(viewer);
  return other.selected
    .filter(
      (doc) =>
        allowed.get(doc.id) === doc.revision && matchesAudience(target.person, doc.alwaysFor),
    )
    .map((doc) => Value.Parse(ContextDocument, mask(doc)));
}

async function preview(context: Context, options: Preview): Promise<ContextAlways> {
  const viewer = await currentViewer(context);
  if (options.as !== undefined && !viewer.person.admin) {
    throw new CommandError(
      "forbidden",
      "Only admins may preview another person's starting context.",
    );
  }
  const { selected, unavailable } = await included(viewer, options);
  const docs = await forTarget(viewer, options, selected);
  const markdown = docs.map((doc) => `## ${doc.id} (${doc.revision})\n${rendered(doc)}`).join("\n");
  return {
    items: docs.map((doc) => listingOf(doc, excerpt(doc.text))),
    estimatedTokens: Math.ceil(markdown.length / 4),
    unavailable,
    ...(options.full === true && { markdown }),
  };
}

export const contextAlways = defineCommand({
  name: "context.always",
  description:
    "Lists company documents included automatically and their approximate combined token cost per conversation. Admins can preview another person's list by email, limited to what the admin can also read. Excludes private preferences and instruction triggers.",
  input: Preview,
  output: ContextAlways,
  effects: "read",
  role: "viewer",
  mcp: "analyst",
  run: async (input, context) => ({ result: await preview(context, input) }),
});
