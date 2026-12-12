import { describe, expect, it } from "bun:test";
import { optionsOf } from "./main.ts";

describe("the check's arguments", () => {
  it("runs every path by default, as the scratch client's people", () => {
    expect(optionsOf([])).toEqual({
      paths: ["petstore", "shopify", "history-trim"],
      admin: "admin@e2e.test",
      developer: "dev@e2e.test",
      report: undefined,
      timeoutMinutes: 30,
    });
  });

  it("takes the paths, the report's file, and the wait", () => {
    const args = ["--path", "petstore", "--report", "r.md"];
    expect(optionsOf([...args, "--timeout-minutes", "5"])).toMatchObject({
      paths: ["petstore"],
      report: "r.md",
      timeoutMinutes: 5,
    });
  });

  it("says what is wrong with the arguments", () => {
    expect(optionsOf(["--path", "klaviyo"])).toContain("no path named klaviyo");
    expect(optionsOf(["--timeout-minutes", "soon"])).toContain("minutes above zero");
    expect(() => optionsOf(["--marts", "EXTERNAL.MARTS"])).toThrow("Unknown option");
  });
});
