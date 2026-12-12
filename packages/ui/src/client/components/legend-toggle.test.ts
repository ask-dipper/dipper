import { describe, expect, it } from "bun:test";
import { activeHidden, isolated, toggled } from "./legend-toggle.ts";

const keys = ["a", "b", "c"];
const none = new Set<string>();

/** The hidden items after a double-click on one: its two clicks, then the double-click. */
const doubleClicked = (hidden: ReadonlySet<string>, key: string) =>
  isolated(toggled(toggled(hidden, keys, key), keys, key), keys, key);

describe("a legend's items", () => {
  it("leaves an item out on a click, and puts it back on the next", () => {
    const out = toggled(none, keys, "b");
    expect([...out]).toEqual(["b"]);
    expect([...toggled(out, keys, "b")]).toEqual([]);
  });

  it("keeps the last item shown", () => {
    const alone = new Set(["a", "b"]);
    expect([...toggled(alone, keys, "c")]).toEqual(["a", "b"]);
  });

  it.each(["a", "b"])("shows %s alone on a double-click, hidden or not", (key) => {
    const others = keys.filter((other) => other !== key);
    expect([...doubleClicked(new Set(["a"]), key)]).toEqual(others);
  });

  it("shows every item on a double-click of the one shown alone", () => {
    expect([...doubleClicked(new Set(["a", "c"]), "b")]).toEqual([]);
  });

  it("hides nothing when fewer than two items remain or every remaining item was hidden", () => {
    expect([...activeHidden(new Set(["a"]), ["a"])]).toEqual([]);
    expect([...activeHidden(new Set(["a", "b"]), ["a", "b"])]).toEqual([]);
    expect([...activeHidden(new Set(["a", "x"]), ["a", "b"])]).toEqual(["a"]);
  });

  it("treats every remaining item as shown on the next click when all of them were hidden", () => {
    const allHidden = new Set(["a", "b"]);
    expect([...toggled(allHidden, ["a", "b"], "a")]).toEqual(["a"]);
    expect([...isolated(allHidden, ["a", "b"], "a")]).toEqual(["b"]);
  });
});
