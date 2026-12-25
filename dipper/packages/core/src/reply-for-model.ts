// What an AI model reads of a changed draft. The web app reads all of it.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Envelope } from "./kernel/command.ts";
import { commandDefinition } from "./registry.ts";
import { DraftView } from "./apps/drafts/schema.ts";

const Changed = Type.Pick(DraftView, ["changes", "code"], { additionalProperties: true });

/**
 * The reply without what the model just wrote or can read again: each change keeps its summary and
 * each file of code its path. app.draft.get returns the rest, and app.component.get the code.
 */
export function replyForModel(name: string, envelope: Envelope): Envelope {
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
