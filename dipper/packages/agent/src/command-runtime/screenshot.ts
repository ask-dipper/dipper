// view.screenshot's result as the AI model reads it (concept/chat.md#screenshots): what the
// picture shows as text, then the picture as an image, never its bytes as text.
import { runAs } from "./run-as.ts";
import { withText } from "../content/blocks.ts";
import type { AgentContext } from "../runtime.ts";
import { draftPictures, Screenshot, type ScriptCall } from "@dipper/core";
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

/** Adds pictures of what code drew, after edits to it. Keep the draft receipt and checks even if the optional visual review fails. */
export async function withDraftPictures(
  calls: readonly ScriptCall[],
  as: AgentContext,
  result: ToolExecutionResult,
): Promise<ToolExecutionResult> {
  const pictures = await draftPictures(
    calls,
    async (input) => runAs(SCREENSHOT, input, as),
    as.signal,
  );
  return pictures.reduce<ToolExecutionResult>((shown, picture) => {
    if (typeof picture === "string") {
      return withText(shown, picture);
    }
    const { base64, mimeType } = picture;
    return {
      ...shown,
      output: [...(shown.output ?? []), { type: "image", data: base64, mimeType }],
    };
  }, result);
}
