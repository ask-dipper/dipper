import type { AiModel } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { ANTHROPIC, FIREWORKS, GATEWAY } from "../../../../../stories/sample-ai.ts";
import type { ModelLists } from "./model-rows.ts";
import { modelGroups, namedModel, withoutKey } from "./model-rows.ts";

const model = (name: string): AiModel => ({
  model: `anthropic/${name}`,
  name,
  contextWindow: 200_000,
  maxOutput: 8000,
  images: true,
  reasoning: true,
  price: { input: 1, output: 2 },
  known: true,
});

const listed = (count: number): ModelLists =>
  new Map([
    [
      "anthropic",
      {
        state: "loaded",
        value: {
          provider: "anthropic",
          from: "provider",
          models: Array.from({ length: count }, (_, index) => model(`claude-${String(index)}`)),
        },
        refreshing: false,
        retry: () => undefined,
      },
    ],
  ]);

const NO_KEY = { ...FIREWORKS, key: { source: "none" } } as const;
const NONE: ReadonlySet<string> = new Set();

it("folds a long list until it is searched or opened", () => {
  const shown = (typed: string, all = NONE) =>
    modelGroups([ANTHROPIC], listed(30), typed, all).map(({ models, hidden }) => [
      models.length,
      hidden,
    ]);
  expect(shown("")).toEqual([[8, 22]]);
  expect(shown("", new Set(["anthropic"]))).toEqual([[30, 0]]);
  expect(shown("CLAUDE 29")).toEqual([[1, 0]]);
});

it("keeps providers with no key apart from the ones that can be asked", () => {
  const providers = [ANTHROPIC, NO_KEY];
  expect(modelGroups(providers, new Map(), "", NONE).map(({ provider }) => provider.id)).toEqual([
    "anthropic",
  ]);
  expect(withoutKey(providers, "fire").map(({ id }) => id)).toEqual(["fireworks"]);
  expect(withoutKey(providers, "claude")).toEqual([]);
});

it("makes a model of a typed name, once, under its provider", () => {
  const names = ["my-model", "acme-gateway/my-model"].map((typed) => namedModel(GATEWAY, typed));
  expect(names.map((each) => each?.model)).toEqual([
    "acme-gateway/my-model",
    "acme-gateway/my-model",
  ]);
  expect(names[0]?.known).toBe(false);
  expect(namedModel(GATEWAY, "two words")).toBeUndefined();
});
