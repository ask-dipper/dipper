// Asks Jev, TypeSafe's decision model, yes/no questions about one state, and gives the probability
// of yes for each (https://docs.typesafe.ai/api). The only module that calls TypeSafe;
// oxlint.config.ts allows fetch here. It never throws: a caller that can't get a decision falls
// back to asking the person, so every failure comes back as a reason.
import Type from "typebox";
import { Value } from "typebox/value";
import { TYPESAFE_ORIGIN } from "../ai/schemas.ts";
import { isTimeout, within } from "../upstream.ts";

/** A decision that takes longer than this isn't worth the wait: the person is asked instead. */
const TIMEOUT_MS = 3000;

export interface DecisionSettings {
  /** TypeSafe's API key. It goes in a header and nowhere else. */
  readonly key: string;
  /** The Jev release to ask, such as jev-1.14.0. */
  readonly model: string;
}

/** A yes/no question about the state, with what a yes and a no mean. */
export interface YesNo {
  readonly instructions: string;
  readonly yes: string;
  readonly no: string;
}

/** Why TypeSafe gave no decision. */
type Undecided = "timeout" | "network" | "http" | "malformed";

type Decided =
  | {
      readonly ok: true;
      readonly inputTokens?: number;
      readonly probabilities: Readonly<Record<string, number>>;
    }
  | {
      readonly ok: false;
      readonly reason: Undecided;
      /** The HTTP status, for `http`. */
      readonly status?: number;
    };

/** Asks every question about the state in one request. */
export type Decider = (
  asked: { readonly state: unknown; readonly questions: Readonly<Record<string, YesNo>> },
  signal?: AbortSignal,
) => Promise<Decided>;

const Metered = Type.Object({ usage: Type.Object({ input_tokens: Type.Integer({ minimum: 0 }) }) });
const Probability = Type.Number({ minimum: 0, maximum: 1 });

// What Dipper reads from TypeSafe's reply. Other fields are ignored.
const Reply = Type.Object({
  answers: Type.Record(Type.String(), Type.Object({ noul: Probability })),
});

/** The probability of yes for each question asked, or undefined when the reply lacks one. */
function probabilitiesOf(
  reply: unknown,
  keys: readonly string[],
): Record<string, number> | undefined {
  if (!Value.Check(Reply, reply)) {
    return undefined;
  }
  const found = keys.flatMap((key): [string, number][] => {
    const answer = reply.answers[key];
    return answer === undefined ? [] : [[key, answer.noul]];
  });
  return found.length === keys.length ? Object.fromEntries(found) : undefined;
}

/**
 * A decider on TypeSafe's Jev. It asks once, with no retry: a late answer is no better than asking
 * the person. Tests pass a local `url` in place of TypeSafe's.
 */
export function typesafeDecider(
  settings: DecisionSettings,
  { url = TYPESAFE_ORIGIN, timeoutMs = TIMEOUT_MS } = {},
): Decider {
  return async ({ state, questions }, signal) => {
    const body = {
      model: settings.model,
      state,
      questions: Object.fromEntries(
        Object.entries(questions).map(([key, { instructions, yes, no }]) => [
          key,
          { type: "noul", instructions, criteria: { true: yes, false: no } },
        ]),
      ),
    };
    try {
      const response = await fetch(`${url}/v1/systemone`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${settings.key}`,
          "content-type": "application/json",
          "user-agent": "dipper",
        },
        body: JSON.stringify(body),
        // A redirect would resend the key and what the person wrote.
        redirect: "error",
        signal: within(timeoutMs, signal),
      });
      if (!response.ok) {
        return { ok: false, reason: "http", status: response.status };
      }
      const reply: unknown = JSON.parse(await response.text());
      const probabilities = probabilitiesOf(reply, Object.keys(questions));
      return probabilities === undefined
        ? { ok: false, reason: "malformed" }
        : {
            ok: true,
            probabilities,
            ...(Value.Check(Metered, reply) ? { inputTokens: reply.usage.input_tokens } : {}),
          };
    } catch (error) {
      // No decision is itself the answer the caller needs: it asks the person instead.
      if (error instanceof SyntaxError) {
        return { ok: false, reason: "malformed" };
      }
      return { ok: false, reason: isTimeout(error) ? "timeout" : "network" };
    }
  };
}
