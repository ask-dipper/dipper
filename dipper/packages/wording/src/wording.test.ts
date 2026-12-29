import { describe, expect, it } from "bun:test";
import { atLeast, LEVELS } from "./levels.ts";
import { wording, wordingProblems } from "./wording.ts";

const TEXTS = wording({
  greeting: { text: { plain: "Your data", technical: "Your warehouse" } },
  count: {
    vars: { rows: "number" },
    text: { plain: "{rows, plural, one {# row} other {# rows}}" },
  },
});

describe("wording", () => {
  it("gives a level without its own text the next plainer one", () => {
    const said = LEVELS.map(({ id }) => TEXTS.at(id).t("greeting"));
    expect(said).toEqual(["Your data", "Your data", "Your warehouse", "Your warehouse"]);
  });

  it("fills in values", () => {
    expect(TEXTS.at("plain").t("count", { rows: 1 })).toBe("1 row");
    expect(TEXTS.at("engineer").t("count", { rows: 2 })).toBe("2 rows");
  });
});

describe("wordingProblems", () => {
  it("passes texts that keep to their level", () => {
    expect(wordingProblems(TEXTS)).toEqual([]);
  });

  it("finds jargon in a plain text, whatever its case, and allows it in a technical one", () => {
    const texts = wording({
      where: { text: { plain: "Runs in a Sandbox.", technical: "Runs in a sandbox." } },
    });
    expect(wordingProblems(texts)).toEqual([
      "where (plain): Replace “Sandbox” with “sealed-off space”.",
    ]);
  });

  it("wants every level of a critical text written out", () => {
    const texts = wording({
      warning: {
        critical: true,
        text: { plain: "This can't be undone.", technical: "Permanent." },
      },
    });
    expect(wordingProblems(texts).map((problem) => problem.split(":")[0])).toEqual([
      "warning (data)",
      "warning (engineer)",
    ]);
  });
});

it("orders the levels from least to most technical", () => {
  expect(atLeast("engineer", "technical")).toBe(true);
  expect(atLeast("technical", "technical")).toBe(true);
  expect(atLeast("data", "technical")).toBe(false);
});
