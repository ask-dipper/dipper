import { describe, expect, it } from "bun:test";
import { builtInFunctions } from "./library.ts";
import { describeSource, readsCommands, usesOf } from "./source.ts";

const SOURCE = `"""Orders per customer,
by month.

Give one row per month.
"""

import pandas as pd


def run(
    data: pd.DataFrame,
    # A comment (with a bracket.
    value: str = ")",
    *,
    keep: list[str] | None = None,
) -> pd.DataFrame:
    return data
`;

describe("what a function's source says", () => {
  it("gives its docstring and its arguments", () => {
    expect(describeSource(SOURCE)).toEqual({
      summary: "Orders per customer, by month.",
      description: "Orders per customer,\nby month.\n\nGive one row per month.",
      signature: 'run(data: pd.DataFrame, value: str = ")", *, keep: list[str] | None = None)',
    });
  });

  it("says what is missing", () => {
    expect(describeSource("x = 1")).toEqual({
      problems: [
        "Open the file with a docstring that says what the function does.",
        "Define the function as def run(...) at the top level.",
      ],
    });
  });

  it("finds the functions it uses, and whether it reads", () => {
    const source = `
trend = dipper.function("builtins.stats.trend")
ltv = dipper.function(
    'workspace.ltv'
)
again = function("workspace.ltv")
mine = function("not.one")
`;
    expect(usesOf(source)).toEqual(["builtins.stats.trend", "workspace.ltv"]);
    expect(readsCommands(source)).toBe(false);
    expect(readsCommands("rows = dipper.query({})")).toBe(true);
    expect(readsCommands("from dipper import function, call\n")).toBe(true);
  });
});

it("describes all nine functions Dipper ships", async () => {
  const shipped = await builtInFunctions();
  expect(shipped.map(({ name }) => name)).toEqual(
    [
      "affinity",
      "anomaly",
      "cluster",
      "explain_change",
      "explain_difference",
      "explain_factors",
      "predict_outcome",
      "test_difference",
      "trend",
    ].map((name) => `builtins.stats.${name}`),
  );
  for (const { source } of shipped) {
    expect(describeSource(source)).not.toHaveProperty("problems");
  }
});
