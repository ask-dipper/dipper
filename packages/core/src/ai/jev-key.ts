// Checks TypeSafe's key with one tiny question to Jev, since TypeSafe has no list to read.
import { jevModel } from "../config.ts";
import { typesafeDecider } from "../typesafe/client.ts";
import type { KeyCheck } from "./catalog.ts";

const TIMEOUT_MS = 10_000;

const REFUSED = new Set([401, 403]);

/** Tests pass a local `url` in place of TypeSafe's. */
export async function checkJevKey(
  key: string,
  { signal, url }: { readonly signal?: AbortSignal | undefined; readonly url?: string } = {},
): Promise<KeyCheck> {
  const decide = typesafeDecider(
    { key, model: jevModel() },
    { timeoutMs: TIMEOUT_MS, ...(url === undefined ? {} : { url }) },
  );
  const decided = await decide(
    {
      state: { text: "Hello" },
      questions: {
        greeting: {
          instructions: "Is the text a greeting?",
          yes: "The text greets someone.",
          no: "The text doesn't greet anyone.",
        },
      },
    },
    signal,
  );
  signal?.throwIfAborted();
  if (decided.ok) {
    return { result: "accepted" };
  }
  const { reason, status } = decided;
  if (status !== undefined && REFUSED.has(status)) {
    return { result: "refused", problem: "TypeSafe refused this key." };
  }
  const problems = {
    timeout: "TypeSafe took too long to answer.",
    network: "Dipper couldn't reach TypeSafe.",
    http: `TypeSafe answered with an error (${String(status)}).`,
    malformed: "TypeSafe's answer isn't one Dipper can read.",
  };
  return { result: "unknown", problem: problems[reason] };
}
