import { mayRun, type Context } from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { offered } from "./commands.ts";
import { writePreview as hostedPreview } from "../write-preview.ts";
import type { PreviewReply } from "./context.ts";

const Change = Type.Object({ name: Type.String(), input: Type.Object({}) });

/** Check the call against the current person's chat commands before revealing any names. */
export async function previewForWorkspace(
  as: Context,
  input: unknown,
): Promise<Static<typeof PreviewReply> | null> {
  if (!Value.Check(Change, input)) {
    return null;
  }
  const command = offered(input.name, input.input);
  if (!command || !mayRun(as.person, command) || !Value.Check(command.input, input.input)) {
    return null;
  }
  const { title, sheets, summary, refusal, widens } = await hostedPreview(
    as,
    input.name,
    input.input,
  );
  return {
    ...(title === undefined ? {} : { title }),
    ...(summary === undefined ? {} : { summary }),
    ...(refusal === undefined ? {} : { refusal }),
    ...(widens === undefined ? {} : { widens }),
    ...(sheets === undefined ? {} : { sheets: [...sheets] }),
  };
}
