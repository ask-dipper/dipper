// What the person reads before note.publish: the exact version, as they may see it. It comes from
// note.get as them, so access and masking are the registry's.
import { fieldsOf, runCommand, type Context } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";

const Shown = Type.Object({
  revision: Type.String(),
  state: Type.String(),
  text: Type.String(),
  subjects: Type.Array(Type.Object({ kind: Type.String(), name: Type.String() })),
  effective: Type.Optional(
    Type.Object({ from: Type.Optional(Type.String()), to: Type.Optional(Type.String()) }),
  ),
});

async function read(as: Context, input: object) {
  const reply = await runCommand("note.get", input, as);
  return reply.ok && Value.Check(Shown, reply.result) ? reply.result : undefined;
}

function days({ from, to }: { readonly from?: string; readonly to?: string }): string {
  const said = [
    ...(from === undefined ? [] : [`from ${from}`]),
    ...(to === undefined ? [] : [`to ${to}`]),
  ];
  return said.length === 0 ? "none given" : said.join(" ");
}

/** Without a revision, note.get reads the published version wherever there is one. */
function replacing(state: string, published: boolean): string {
  if (state === "published") {
    return "This version is already published.";
  }
  return published ? "Replaces the published version." : "This is its first published version.";
}

/** Undefined when the person can't read that version, so the question says nothing of it. */
export async function noteShown(as: Context, input: unknown): Promise<string | undefined> {
  const fields = fieldsOf(input);
  const id = fields.get("id");
  const revision = fields.get("revision");
  if (typeof revision !== "string") {
    return undefined;
  }
  const note = await read(as, { id, revision });
  if (note?.revision !== revision) {
    return undefined;
  }
  const live = await read(as, { id });
  if (live === undefined) {
    return undefined;
  }
  return [
    `About: ${note.subjects.map(({ kind, name }) => `${name} (${kind})`).join(", ")}`,
    `Days: ${days(note.effective ?? {})}`,
    replacing(note.state, live.state !== "draft"),
    "",
    note.text,
  ].join("\n");
}
