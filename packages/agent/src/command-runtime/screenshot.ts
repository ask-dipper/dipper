// view.screenshot's result as the AI model reads it (concept/chat.md#screenshots): what the
// picture shows as text, then the picture as an image, never its bytes as text.
import Type from "typebox";
import { runAs } from "./run-as.ts";
import type { AgentContext } from "../runtime.ts";
import { failure, Screenshot, type Envelope } from "@dipper/core";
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

const CustomWrite = Type.Object({ id: Type.String() });

/** Keep the draft receipt and checks even if the optional visual review fails. */
export async function withDraftPicture(
  name: string,
  envelope: Envelope,
  as: AgentContext,
  result: ToolExecutionResult,
): Promise<ToolExecutionResult> {
  if (
    (name !== "app.custom.create" && name !== "app.custom.edit") ||
    !envelope.ok ||
    !Value.Check(CustomWrite, envelope.result)
  ) {
    return result;
  }
  const shot = await runAs(SCREENSHOT, { app: envelope.result.id, draft: true }, as).catch(
    (error: unknown) => {
      if (as.signal?.aborted === true) {
        throw error;
      }
      // A browser crash must not make the agent retry a write that already succeeded.
      return failure("upstream", "The browser couldn't capture the draft.");
    },
  );
  if (shot.ok && Value.Check(Screenshot, shot.result)) {
    const { base64, mimeType } = shot.result;
    return {
      ...result,
      output: [...(result.output ?? []), { type: "image", data: base64, mimeType }],
    };
  }
  const reason = shot.ok ? "Invalid image result." : shot.error.message;
  return {
    ...result,
    output: [
      ...(result.output ?? []),
      { type: "text", text: `Draft screenshot unavailable: ${reason}` },
    ],
  };
}
