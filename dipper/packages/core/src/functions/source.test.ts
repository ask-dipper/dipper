import { describe, expect, it } from "bun:test";
import { changeText, readsCommands, usesOf } from "./source.ts";

describe("what a function's source says", () => {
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
});
