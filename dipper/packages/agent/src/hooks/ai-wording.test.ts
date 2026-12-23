import { describe, expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const NOTHING_SHOWN = { title: undefined, summary: undefined };

const allowing = (input: unknown) => {
  const { question, options } = writeQuestion("ai.models.set", input, NOTHING_SHOWN);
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
});
