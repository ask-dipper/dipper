// view.screenshot's result as the AI model reads it (concept/chat.md#screenshots): what the
// picture shows as text, then the picture as an image, never its bytes as text.
import { runAs } from "./run-as.ts";
import { withText } from "../content/blocks.ts";
import type { AgentContext } from "../runtime.ts";
import { draftPicture, Screenshot, type Envelope } from "@dipper/core";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";

/** The command that takes a picture of an app for the agent. */
export const SCREENSHOT = "view.screenshot";

/** Why a screenshot fails when the AI model can't read images, instead of a picture it would drop. */
export const NO_IMAGES =
  "This AI model can't read images, so it can't look at a screenshot. Check the app's settings and data instead.";

/**
 * The result with the picture taken out of its JSON and sent after it as an image, or undefined
 * when the result isn't a screenshot.
 */
export function screenshotOutput(
  result: unknown,
  asOf: string | null | undefined,
): ToolExecutionResult | undefined {
  if (!Value.Check(Screenshot, result)) {
    return undefined;
  }
  const { base64, mimeType, ...shown } = result;
  const body = {
    result: { ...shown, picture: "The picture follows. The chat shows it to the person too." },
    asOf,
  };
  return {
    output: [
      { type: "text", text: JSON.stringify(body) },
      { type: "image", data: base64, mimeType },
    ],
  };
}

/** Adds a picture of what code drew, after an edit to it. Keep the draft receipt and checks even if the optional visual review fails. */
export async function withDraftPicture(
  call: { readonly name: string; readonly input: unknown },
  envelope: Envelope,
  as: AgentContext,
  result: ToolExecutionResult,
): Promise<ToolExecutionResult> {
  const picture = await draftPicture(
    call,
    envelope,
    async (input) => runAs(SCREENSHOT, input, as),
    as.signal,
  );
  if (picture === undefined) {
    return result;
  }
  if (typeof picture === "string") {
    return withText(result, picture);
  }
  const { base64, mimeType } = picture;
  return {
    ...result,
    output: [...(result.output ?? []), { type: "image", data: base64, mimeType }],
  };
}
