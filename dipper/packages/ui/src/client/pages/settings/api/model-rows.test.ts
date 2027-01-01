import { expect, it } from "bun:test";
import { ANTHROPIC, FIREWORKS, GATEWAY } from "../../../../../stories/sample-ai.ts";
import { modelGroups, namedModel, withoutKey } from "./model-rows.ts";

const NO_KEY = { ...FIREWORKS, key: { source: "none" } } as const;
const NONE: ReadonlySet<string> = new Set();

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
