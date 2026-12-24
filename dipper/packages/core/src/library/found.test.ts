import { expect, it } from "bun:test";
import { finder, textsOf } from "./found.ts";

const catalog = {
  entries: [{ title: "Refund rate" }, { title: "Orders" }],
  nameOf: ({ title }: { readonly title: string }) => title,
};

/** `words` are as discover gives them, singular. */
const found = (words: readonly string[]) =>
  finder(words.join(" "), words, textsOf(catalog))
    .find(catalog)
    .map(({ title }) => title);

it("reads the first unknown words of a long text as misspelled, and leaves the rest", () => {
  const unknown = Array.from({ length: 20 }, (_, index) => `zzqx${String(index)}`);
  expect(found([...unknown.slice(1), "refnd"])).toEqual(["Refund rate"]);
  expect(found([...unknown, "refnd"])).toEqual([]);
  expect(found([...unknown, "order"])).toEqual(["Orders"]);
});
