// What the person allows in a chat that no kernel stands behind, such as a support chat: this
// process keeps the answers and makes the changes itself. Everywhere else conversation.answer brings
// the kernel's own (core's chat/allowed.ts).
import type { AllowedWrite, Approvals, ChatWork, Ended, Ran } from "@dipper/core";
import { labeledText } from "../content/result-label.ts";

const INTERRUPTED =
  "internal: Dipper couldn't finish running it, so it may or may not have taken effect. Check what it changed before you ask to run it again.";

/** How each call went, as the AI model reads it. */
export const ranOf = ({ calls }: AllowedWrite, ended: readonly Ended[]): Ran[] =>
  ended.map((each, index) => {
    if (!("why" in each)) {
      return each;
    }
    const why = each.why ?? INTERRUPTED;
    return { ok: false, result: labeledText(calls[index]?.command ?? "", why) };
  });

/** Runs the calls in order, since one may build on another. None follows one that broke. */
async function runEach(run: ChatWork["run"], write: AllowedWrite): Promise<Ended[]> {
  const ended: Ended[] = [];
  for (const call of write.calls) {
    try {
      ended.push(await run(write.conversation, call, { testRun: write.testRun }));
    } catch {
      return [...ended, { ok: false, why: null }];
    }
  }
  return ended;
}

/** Keeps each answer for as long as this process runs. `run` runs a command, with its checks. */
export function approvalsHere(run: ChatWork["run"], tell: ChatWork["tell"]): Approvals {
  const kept = new Map<string, { readonly allowed: boolean; over?: Promise<void> }>();
  const keyOf = ({ conversation, set }: AllowedWrite): string => `${conversation}:${set}`;
  return {
    decide: async (write, yes) => {
      const first = kept.get(keyOf(write));
      kept.set(keyOf(write), first ?? { allowed: yes });
      return Promise.resolve({ allowed: first?.allowed ?? yes, mine: first === undefined });
    },
    carryOut: async (write) => {
      const answer = kept.get(keyOf(write));
      if (answer !== undefined) {
        answer.over ??= runEach(run, write).then(async (ended) => tell(write.owner, write, ended));
        await answer.over;
      }
    },
    lost: async () => Promise.resolve([]),
  };
}
