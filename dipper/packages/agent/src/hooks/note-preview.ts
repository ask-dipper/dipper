// What the person reads before note.publish: the exact version, as they may see it. It comes from
// note.get as them, so access and masking are the registry's.
import { fieldsOf, findApp, hasContactMask, runCommand, type Context } from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

const Attribution = {
  id: Type.String(),
  revision: Type.String(),
  author: Type.String(),
  publishedAt: Type.String(),
};
const Named = Type.Object({ ...Attribution, state: Type.String(), text: Type.String() });
const Shown = Type.Object({
  corrects: Type.Optional(
    Type.Object({
      ...Attribution,
      newer: Type.Optional(Type.Boolean()),
      excerpt: Type.Optional(Type.String()),
    }),
  ),
  correctedBy: Type.Optional(Type.Array(Type.Object(Attribution))),
  revision: Type.String(),
  state: Type.String(),
  text: Type.String(),
  evidenceLabels: Type.Optional(Type.Array(Type.String())),
  evidence: Type.Optional(
    Type.Array(
      Type.Object({
        relation: Type.String(),
        kind: Type.String(),
        id: Type.String(),
        revision: Type.Optional(Type.String()),
        changed: Type.Optional(Type.Boolean()),
      }),
    ),
  ),
  subjects: Type.Array(Type.Object({ kind: Type.String(), name: Type.String() })),
  effective: Type.Optional(
    Type.Object({ from: Type.Optional(Type.String()), to: Type.Optional(Type.String()) }),
  ),
});

/** The days a note names, or nothing for one about no days. */
function days({ from, to }: { readonly from?: string; readonly to?: string }): string[] {
  const said = [
    ...(from === undefined ? [] : [`from ${from}`]),
    ...(to === undefined ? [] : [`to ${to}`]),
  ];
  return said.length === 0 ? [] : [`Days: ${said.join(" ")}`];
}

/** Only a note that was published before has anything to say of it. */
function replacing(state: string, published: boolean): string[] {
  if (state === "published") {
    return ["This version is already published."];
  }
  return published ? ["Replaces the published version."] : [];
}

type Subject = Static<typeof Shown>["subjects"][number];

/** What a note is about, as people call it: an app by its title, while they can open it. */
async function about(as: Context, { kind, name }: Subject): Promise<string> {
  if (kind === "workspace") {
    return "the whole company";
  }
  if (kind !== "app" && kind !== "analysis") {
    return `${name} (${kind === "member" ? "metric" : kind})`;
  }
  const app = await findApp(as, name).catch(() => undefined);
  return app?.title ?? name;
}

function corrections({ corrects, correctedBy }: Static<typeof Shown>): string[] {
  const lines = (correctedBy ?? []).map(
    (link) =>
      `Corrected by ${link.author}, ${link.publishedAt} (${link.id}, revision ${link.revision})`,
  );
  if (corrects) {
    lines.unshift(
      `Corrects: ${corrects.author}, ${corrects.publishedAt} (${corrects.id}, revision ${corrects.revision})`,
      ...(corrects.newer === true ? ["A newer version of the original exists."] : []),
      `Original excerpt: ${JSON.stringify(corrects.excerpt)}`,
      "Your correction:",
    );
  }
  return lines;
}

interface Preview {
  summary: string | undefined;
  refusal?: string;
  retryNote?: boolean;
  noteEvidence?: string;
}

/** What a note says and stands on, with its own words last. */
function noteLines(
  note: Static<typeof Shown>,
  subjects: readonly string[],
  published: boolean,
): string[] {
  return [
    `About: ${subjects.join(", ")}`,
    ...days(note.effective ?? {}),
    ...(note.evidence ?? []).map(
      ({ relation, kind, id: target, revision: cited, changed }, index) => {
        const label = note.evidenceLabels?.[index] ?? "name unavailable";
        const version = cited !== undefined ? ` revision ${cited}` : "";
        return `Evidence (${relation}): ${label} (${kind}) ${target}${version}${changed === true ? " (changed since cited)" : ""}`;
      },
    ),
    ...replacing(note.state, published),
    ...corrections(note),
    ...(hasContactMask(note.text)
      ? ["Contact details are hidden here. People allowed to see them will."]
      : []),
    "",
    note.text,
  ];
}

/** Only a readable revision can supply a preview. */
export async function noteShown(as: Context, input: unknown): Promise<Preview> {
  const fields = fieldsOf(input);
  const id = fields.get("id");
  const revision = fields.get("revision");
  if (typeof revision !== "string") {
    return { summary: undefined };
  }
  let noteEvidence: string | undefined;
  let published = false;
  const reply = await runCommand(
    "note.get",
    { id, revision, evidenceLabels: true },
    {
      ...as,
      previewEvidence: (digest, live) => {
        noteEvidence = digest;
        published = live;
      },
    },
  );
  if (!reply.ok) {
    return {
      summary: undefined,
      ...(reply.error.code === "upstream" && { refusal: reply.error.message, retryNote: true }),
    };
  }
  const note = reply.result;
  if (!Value.Check(Shown, note) || note.revision !== revision) {
    return { summary: undefined };
  }
  if (note.state === "replaced") {
    return {
      summary: undefined,
      refusal: "This version was replaced. Revise the current version before publishing.",
    };
  }
  if (noteEvidence === undefined) {
    return { summary: undefined };
  }
  const subjects = await Promise.all(note.subjects.map(async (subject) => about(as, subject)));
  return { noteEvidence, summary: noteLines(note, subjects, published).join("\n") };
}

/** Both notes in full, since the person says that one takes the other's place. */
export async function replacementShown(as: Context, input: unknown): Promise<Preview> {
  const fields = fieldsOf(input);
  const read = async (side: string) => {
    const exact = fieldsOf(fields.get(side));
    const [id, revision] = [exact.get("id"), exact.get("revision")];
    const reply = await runCommand("note.get", { id, revision }, as);
    return typeof revision === "string" && reply.ok && Value.Check(Named, reply.result)
      ? {
          revision,
          told: `${reply.result.author}, ${reply.result.publishedAt}\n${reply.result.text}`,
        }
      : undefined;
  };
  const [original, replacement] = await Promise.all([read("original"), read("replacement")]);
  if (original === undefined || replacement === undefined) {
    return { summary: undefined };
  }
  return {
    summary: `Old note: ${original.told}\n\nReplaced by: ${replacement.told}`,
    // The words of a version never change, so the two versions are all there is to compare.
    noteEvidence: `${original.revision} ${replacement.revision}`,
  };
}

/** The published note in full, so the person confirms which note they are withdrawing. */
export async function withdrawalShown(as: Context, input: unknown): Promise<Preview> {
  const fields = fieldsOf(input);
  const [id, revision] = [fields.get("id"), fields.get("revision")];
  if (typeof revision !== "string") {
    return { summary: undefined };
  }
  const reply = await runCommand("note.get", { id, revision }, as);
  if (
    !reply.ok ||
    !Value.Check(Named, reply.result) ||
    reply.result.revision !== revision ||
    reply.result.state !== "published"
  ) {
    return { summary: undefined };
  }
  return {
    summary: `${reply.result.author}, ${reply.result.publishedAt}\n${reply.result.text}`,
    noteEvidence: revision,
  };
}
