// What an AI model reads of a changed draft, or of the preview of a long model file. The web app
// reads all of it.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Envelope } from "./calls/command.ts";
import { commandDefinition } from "./registry.ts";
import { DraftView } from "./apps/drafts/schema.ts";
import { diffText } from "./drafts/line-diff.ts";

const Changed = Type.Pick(DraftView, ["changes", "code"], { additionalProperties: true });

/** The preview of a draft of one file of the Cube model, cube.edit's or cube.view.edit's. */
const FilePreview = Type.Object({
  files: Type.Array(
    Type.Object({
      file: Type.String({ pattern: "^model/" }),
      before: Type.String(),
      text: Type.String(),
    }),
    { minItems: 1 },
  ),
});

/** The most characters of a file, now and as drafted together, a model reads whole. */
const MOST_WHOLE = 8000;

/** A long file as only its changed lines. cube.get and cube.view.get return the whole of it. */
function changedLines(envelope: Extract<Envelope, { ok: true }>): Envelope {
  const { result } = envelope;
  if (!Value.Check(FilePreview, result)) {
    return envelope;
  }
  const files = result.files.map((each) => {
    const { file, before, text } = each;
    if (before.length + text.length <= MOST_WHOLE) {
      return each;
    }
    const diff = diffText(before, text);
    const more = "Changes omitted. Read the full file with cube.get or cube.view.get.";
    if (diff === undefined) {
      return { file, diff: more };
    }
    return {
      file,
      diff: diff.length <= MOST_WHOLE ? diff : `${diff.slice(0, MOST_WHOLE)}\n… ${more}`,
    };
  });
  return { ...envelope, result: { ...result, files } };
}

/**
 * The reply without what the model just wrote or can read again: each change keeps its summary and
 * each file of code its path. app.draft.get returns the rest, and app.component.get the code.
 */
export function replyForModel(name: string, envelope: Envelope): Envelope {
  if (envelope.ok && name === "draft.preview") {
    return changedLines(envelope);
  }
  if (!envelope.ok || commandDefinition(name)?.effects !== "write") {
    return envelope;
  }
  const { result } = envelope;
  if (!Value.Check(Changed, result)) {
    return envelope;
  }
  const { changes, code } = result;
  return {
    ...envelope,
    result: {
      ...result,
      changes: changes.map(({ op: _op, ...change }) => change),
      ...(code === undefined ? {} : { code: code.map(({ path }) => ({ path })) }),
    },
  };
}
