import { describe, expect, it } from "bun:test";
import type { WritePreview } from "../runtime.ts";
import { writeQuestion } from "./wordings.ts";

const NOTHING_SHOWN: WritePreview = { title: undefined, summary: undefined };

const allowing = (input: unknown, shown = NOTHING_SHOWN) => {
  const { question, options } = writeQuestion("ai.models.set", input, shown);
  return [question, options[0]?.description];
};

describe("the question before ai.models.set", () => {
  it("names each model, its price, and every setting", () => {
    expect(
      allowing({
        regular: { model: "acme/large", details: { price: { input: 3, output: 15 } } },
        fast: null,
        routing: false,
        thinking: "low",
        fastThinking: null,
      }),
    ).toEqual([
      "Change the AI models everyone uses?",
      "The regular model becomes acme/large. Dipper counts $3 for what it reads, $15 for what it writes, per million tokens, unless it knows its price. The fast model goes back to Dipper's default. Every question goes to the regular model. The regular model's thinking becomes low. The fast model's thinking goes back to the default. New chats use them straight away.",
    ]);
  });

  it("says plainly that chat goes off for everyone, and what is kept", () => {
    const off =
      "Nobody can ask Dipper, here or in any other chat, until an admin turns chat on again in Settings. Routines and app summaries pause. Conversations, models, keys and limits are kept.";
    expect(allowing({ enabled: false })).toEqual(["Turn AI chat off for everyone?", off]);
    expect(allowing({ enabled: false, routing: false })).toEqual([
      "Turn AI chat off for everyone and change its AI models?",
      `${off} Every question goes to the regular model.`,
    ]);
    expect(allowing({ enabled: true })).toEqual([
      "Turn AI chat on for everyone?",
      "Everyone can ask Dipper again. Routines and app summaries run again.",
    ]);
  });

  it("says that a server started with a model of its own goes on for now", () => {
    const pinned = { title: undefined, summary: "openai/gpt-6.2-sol" };
    expect(allowing({ enabled: false }, pinned)[1]).toStartWith(
      "The server was started with openai/gpt-6.2-sol, so chat goes on for now. Once it's started without that model, this counts: Nobody can ask Dipper",
    );
  });
});
