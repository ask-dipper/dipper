// What the person reads before note.publish: the exact version, as they may see it. It comes from
// note.get as them, so access and masking are the registry's.
import { fieldsOf, findApp, hasContactMask, runCommand, type Context } from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Delivery, deliveryLines, isLimited } from "./note-delivery.ts";

const Attribution = {
  id: Type.String(),
  revision: Type.String(),
  title: Type.String(),
  author: Type.String(),
  publishedAt: Type.String(),
};
const Words = {
  title: Type.String(),
  topics: Type.Optional(Type.Array(Type.String())),
  aliases: Type.Optional(Type.Array(Type.String())),
  text: Type.String(),
};
const Named = Type.Object({ ...Attribution, ...Words, ...Delivery, state: Type.String() });
const Live = Type.Object({ ...Delivery, state: Type.Literal("published") });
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
  ...Words,
  ...Delivery,
  /** A draft from before notes had titles, which can't be published until it has one. */
  titleDerived: Type.Optional(Type.Boolean()),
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

type Words = Pick<Static<typeof Named>, keyof typeof Words>;

/** What people find a note by: its title, then its topics and the other names it goes by. */
function headed({ title, topics = [], aliases = [] }: Words): string[] {
  return [
    `Title: ${title}`,
    ...(topics.length === 0 ? [] : [`Topics: ${topics.join(", ")}`]),
    ...(aliases.length === 0 ? [] : [`Also called: ${aliases.join(", ")}`]),
  ];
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
      `Corrected by ${link.author}, ${link.publishedAt}: ${link.title} (${link.id}, revision ${link.revision})`,
  );
  if (corrects) {
    lines.unshift(
      `Corrects: ${corrects.author}, ${corrects.publishedAt}: ${corrects.title} (${corrects.id}, revision ${corrects.revision})`,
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
  live: Static<typeof Live> | undefined,
): string[] {
  const head = headed(note);
  return [
    ...head,
    `About: ${subjects.join(", ")}`,
    ...days(note.effective ?? {}),
    ...(note.evidence ?? []).map(
      ({ relation, kind, id: target, revision: cited, changed }, index) => {
        const label = note.evidenceLabels?.[index] ?? "name unavailable";
        const version = cited !== undefined ? ` revision ${cited}` : "";
        return `Evidence (${relation}): ${label} (${kind}) ${target}${version}${changed === true ? " (changed since cited)" : ""}`;
      },
    ),
    ...deliveryLines(note, live),
    ...replacing(note.state, live !== undefined),
    ...corrections(note),
    ...(hasContactMask([...head, note.text].join("\n"))
      ? ["Contact details are hidden here. People allowed to see them will."]
      : []),
    "",
    note.text,
  ];
}

type Replies = Awaited<ReturnType<typeof runCommand>>;

/** No preview, and when the read only failed for now, why, so the person can try again. */
const unread = (reply: Replies): Preview => ({
  summary: undefined,
  ...(!reply.ok &&
    reply.error.code === "upstream" && { refusal: reply.error.message, retryNote: true }),
});

/** Why this version can't be published, or undefined when it can. */
function unpublishable(note: Static<typeof Shown>): string | undefined {
  if (note.state === "replaced") {
    return "This version was replaced. Revise the current version before publishing.";
  }
  return note.state === "draft" && note.titleDerived === true
    ? "This draft was written before notes had titles. Revise it with a title before publishing."
    : undefined;
}

/** The version with who gets it, beside who gets the published one it would replace. */
async function besideLive(
  as: Context,
  note: Static<typeof Shown>,
  /** The note's ID when a version of it is published. */
  publishedId: unknown,
): Promise<Preview> {
  let live: Static<typeof Live> | undefined;
  if (publishedId !== undefined) {
    const reply = await runCommand("note.get", { id: publishedId }, as);
    if (!reply.ok || !Value.Check(Live, reply.result)) {
      const failed = unread(reply);
      return {
        refusal:
          "You can’t read the published version this would replace, so Dipper can’t show what changes.",
        ...failed,
      };
    }
    live = reply.result;
  }
  const subjects = await Promise.all(note.subjects.map(async (subject) => about(as, subject)));
  return { summary: noteLines(note, subjects, live).join("\n") };
}

/** Only a readable revision can supply a preview. */
export async function noteShown(as: Context, input: unknown): Promise<Preview> {
  const fields = fieldsOf(input);
  const [id, revision] = [fields.get("id"), fields.get("revision")];
  if (typeof revision !== "string") {
    return { summary: undefined };
  }
  const seen: { evidence?: string; published: boolean } = { published: false };
  const reply = await runCommand(
    "note.get",
    { id, revision, evidenceLabels: true },
    {
      ...as,
      previewEvidence: (digest, live) => {
        seen.evidence = digest;
        seen.published = live;
      },
    },
  );
  if (!reply.ok) {
    return unread(reply);
  }
  const note = reply.result;
  if (!Value.Check(Shown, note) || note.revision !== revision) {
    return { summary: undefined };
  }
  const refusal = unpublishable(note);
  if (refusal !== undefined || seen.evidence === undefined) {
    return { summary: undefined, ...(refusal !== undefined && { refusal }) };
  }
  return {
    ...(await besideLive(as, note, seen.published ? id : undefined)),
    noteEvidence: seen.evidence,
  };
}

/** A published note in full: whose it is, what it is called and what it says. */
function inFull(note: Static<typeof Named>): string {
  return [
    `${note.author}, ${note.publishedAt}`,
    ...headed(note),
    ...(isLimited(note) ? deliveryLines(note) : []),
    "",
    note.text,
  ].join("\n");
}

/** Both notes in full, since the person says that one takes the other's place. */
export async function replacementShown(as: Context, input: unknown): Promise<Preview> {
  const fields = fieldsOf(input);
  const read = async (side: string) => {
    const exact = fieldsOf(fields.get(side));
    const [id, revision] = [exact.get("id"), exact.get("revision")];
    const reply = await runCommand("note.get", { id, revision }, as);
    return typeof revision === "string" && reply.ok && Value.Check(Named, reply.result)
      ? { revision, told: inFull(reply.result) }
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
    summary: inFull(reply.result),
    noteEvidence: revision,
  };
}
