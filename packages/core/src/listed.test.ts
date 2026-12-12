import { describe, expect, it } from "bun:test";
import { listed } from "./listed.ts";

describe("listed", () => {
  it("joins with and by default", () => {
    expect(listed([])).toBe("");
    expect(listed(["a"])).toBe("a");
    expect(listed(["a", "b"])).toBe("a and b");
    expect(listed(["a", "b", "c"])).toBe("a, b, and c");
  });

  it("joins with or before the last when asked", () => {
    expect(listed(["a"], "or")).toBe("a");
    expect(listed(["a", "b"], "or")).toBe("a or b");
    expect(listed(["a", "b", "c"], "or")).toBe("a, b, or c");
  });
});
