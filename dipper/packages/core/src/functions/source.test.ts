import { describe, expect, it } from "bun:test";
import { builtInFunctions } from "./shared.ts";
import { changeText, describeSource, readsCommands, usesOf } from "./source.ts";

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

  it("reads the run Python keeps, not an example in the text, and the spaces inside quotes", () => {
    const source = `"""Top customers.

def run(data, days):
    how a script might call it
"""

def run(old):
    pass

NOTE = """
def run(noted):
"""

def run(
    data: pd.DataFrame,
    kind: Literal["new  customers", "all"] = "all",
):
    return data
`;
    expect(describeSource(source)).toMatchObject({
      signature: 'run(data: pd.DataFrame, kind: Literal["new  customers", "all"] = "all")',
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
    // dipper.note does nothing, so it reaches no command.
    expect(readsCommands('dipper.note("Synced 10 rows")')).toBe(false);
    expect(readsCommands("from dipper import note\n")).toBe(false);
  });
});

describe("changing a source's text", () => {
  const upper = (source: string): string => changeText(source, (text) => text.toUpperCase());

  it("changes strings and comments, and no code", () => {
    expect(upper(`a = 'it\\'s' + "b" # c "d"\ne = f(r"g", if"h", b'')`)).toBe(
      `a = 'IT\\'S' + "B" # C "D"\ne = f(R"G", if"H", B'')`,
    );
    expect(upper(`"""a "quoted" b\n# c\n""" + d + '''e'''`)).toBe(
      `"""A "QUOTED" B\n# C\n""" + d + '''E'''`,
    );
  });

  it("reads an f-string's fields as code, with the strings in them as text", () => {
    expect(upper(`x = f"a {b["c"]:,} {{d}} {e({'g': 1})}"`)).toBe(
      `x = F"A {b["C"]:,} {{D}} {e({'G': 1})}"`,
    );
    expect(upper(`f"""a\n{b}\n"""; c`)).toBe(`F"""A\n{b}\n"""; c`);
  });

  it("reads a string that never ends as code, without slowing down", () => {
    const open = `f"""${"{a} {{b}} ".repeat(5000)}`;
    // It starts with a whole empty string, f"", and the rest is code.
    expect(upper(open)).toBe(open.replace('f""', 'F""'));
  });
});

it("describes all ten functions Dipper ships", async () => {
  const shipped = await builtInFunctions();
  expect(shipped.map(({ name }) => name)).toEqual(
    [
      "affinity",
      "anomaly",
      "cluster",
      "compare_rows",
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
