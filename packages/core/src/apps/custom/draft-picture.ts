// The picture of a custom app's draft that follows each write to it, for the surfaces that hand
// results to an AI model (concept/custom-apps.md). Each surface adds it to its own kind of result.
import type { Static } from "typebox";
import Type from "typebox";
import { Value } from "typebox/value";
import { Screenshot } from "@dipper/contracts";
import { failure, type Envelope } from "../../command.ts";

const WRITES: ReadonlySet<string> = new Set(["app.custom.create", "app.custom.edit"]);

/** Whether the command writes a custom app's draft. */
export const writesCustomDraft = (name: string): boolean => WRITES.has(name);

const Written = Type.Object({ id: Type.String() });

/** How the surface runs a command as the person, and when it stops waiting. */
interface PictureCall {
  readonly run: (name: string, input: unknown) => Promise<Envelope>;
  readonly signal?: AbortSignal | undefined;
}

/**
 * The draft's picture after a custom app write, a note saying why there is none, or undefined after
 * any other command. A failed picture never fails the write, which has already happened, or the
 * agent would try it again. Only a call that was stopped throws.
 */
export async function draftPicture(
  name: string,
  envelope: Envelope,
  { run, signal }: PictureCall,
): Promise<Static<typeof Screenshot> | string | undefined> {
  if (!writesCustomDraft(name) || !envelope.ok || !Value.Check(Written, envelope.result)) {
    return undefined;
  }
  const input = { app: envelope.result.id, draft: true };
  const shot = await run("view.screenshot", input).catch((error: unknown) => {
    if (signal?.aborted === true) {
      throw error;
    }
    return failure("upstream", "The browser couldn't capture the draft.");
  });
  if (shot.ok && Value.Check(Screenshot, shot.result)) {
    return shot.result;
  }
  const reason = shot.ok ? "Invalid image result." : shot.error.message;
  return `Draft screenshot unavailable: ${reason}`;
}
