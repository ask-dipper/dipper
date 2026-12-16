// Each write command's own words: found in one registry, and only for an input its schema accepts.
import { commands, DEFAULT_HOME_DAYS } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { WORDED, wordingOf, writeQuestion } from "./wordings.ts";

const NONE = { title: undefined, summary: undefined };

describe("a write's own words", () => {
  it.each(["bucket", "disk"])(
    "explains preparation, the host hold and rollback for %s",
    (direction) => {
      const wording = wordingOf("lake.move.start", {
        direction,
        confirm: true,
        version: `1795000000000.${"a".repeat(64)}`,
      });
      expect(wording?.question).toContain(direction);
      expect(wording?.allowing).toContain("verify");
      expect(wording?.allowing).toContain("pauses");
      expect(wording?.allowing).toContain("disk");
    },
  );
  it("summarizes the whole edit and calls out clears without sampling cells", () => {
    const cells = {
      A1: { value: 1 },
      A2: { value: 2 },
      A3: { value: 3 },
      A4: { value: 4 },
      A5: { value: 5 },
      B1: null,
      B2: { value: 7 },
      B3: { value: 8 },
    };
    const input = { app: "plan", revision: 1, ops: [{ op: "setCells", sheetId: "costs", cells }] };
    const shown = { title: "Plan", summary: undefined, sheets: new Map([["costs", "Costs"]]) };
    const description = writeQuestion("app.workbook.edit", input, shown).options[0]?.description;
    expect(description).toContain("Write 7 cells and clear 1 cell on Costs.");
    expect(description).not.toContain("A1");
    expect(description).toContain("may replace existing content");
  });

  it("keeps a model build to a question and short impact even across many operations", () => {
    const ops = Array.from({ length: 70 }, (_, i) => ({
      op: "setCells",
      sheetId: "forecast",
      cells: { [`B${String(i + 1)}`]: { formula: "=SUM(A1:A15)", bold: true } },
    }));
    const input = {
      app: "plan",
      revision: 1,
      purpose: "Build a revenue model",
      ops: [
        { op: "addSheet", sheetId: "forecast", name: "Forecast" },
        ...ops,
        { op: "deleteSheet", sheetId: "prior", name: "Old plan" },
      ],
    };
    const approval = writeQuestion("app.workbook.edit", input, {
      title: "Budget",
      summary: undefined,
    });
    expect(approval.question).toBe("Build a revenue model in Budget?");
    const text = approval.options[0]?.description;
    expect(text).toContain("Delete the sheet Old plan");
    expect(text).toContain("Fill 70 cells on Forecast");
    expect(text).not.toMatch(/SUM|bold|\n|may replace/u);
    expect(text?.length).toBeLessThan(150);
  });

  it("includes clearing on later tabs without a list of individual writes", () => {
    const names = ["Revenue", "Spend", "Costs", "Profit", "Inventory"];
    const ops = names.map((sheetId, index) => ({
      op: "setCells",
      sheetId: sheetId.toLowerCase(),
      cells: { A1: index === 4 ? null : { value: 12345 } },
    }));
    const input = { app: "plan", revision: 1, purpose: "Update the forecast", ops };
    const question = writeQuestion("app.workbook.edit", input, {
      title: "Budget",
      summary: undefined,
      sheets: new Map(names.map((name) => [name.toLowerCase(), name])),
    });
    expect(question.options[0]?.description).toBe(
      "Write 4 cells and clear 1 cell on Revenue, Spend, and 3 other tabs. This may replace existing content.",
    );
  });

  it("states when a workbook edit clears cells and resets manual sizes", () => {
    const input = {
      app: "plan",
      revision: 3,
      ops: [
        {
          op: "setCells",
          sheetId: "s",
          cells: { A1: null, B1: { value: false }, C2: { text: "=A1" }, D4: { bold: true } },
        },
        { op: "setSizes", sheetId: "s", sizes: null },
      ],
    };
    const shown = { title: "Plan", summary: undefined, sheets: new Map([["s", "Costs"]]) };
    const allowing = writeQuestion("app.workbook.edit", input, shown).options[0]?.description;
    expect(allowing).toContain("Clear Costs!A1.");
    expect(allowing).toContain("Set Costs!B1 to false.");
    expect(allowing).toContain('Set Costs!C2 to "=A1".');
    expect(allowing).toContain("Set Costs!D4 to a blank cell (bold).");
    expect(allowing).toContain("Reset row heights and column widths on Costs.");
  });

  it("names destructive workbook edits and distinguishes positions from sheet IDs", () => {
    const input = {
      app: "plan",
      revision: 3,
      ops: [
        { op: "renameSheet", sheetId: "s", name: "Plan" },
        { op: "lockSheet", sheetId: "s", locked: false },
        { op: "deleteLines", axis: "column", start: 2, count: 2, sheetId: "s" },
        { op: "moveLines", axis: "row", start: 4, count: 1, to: 2, sheetId: "s" },
        { op: "deleteSheet", sheetId: "s", name: "Plan" },
      ],
    };
    const shown = { title: "Costs", summary: undefined, sheets: new Map([["s", "Budget"]]) };
    const text = writeQuestion("app.workbook.edit", input, shown).options[0]?.description;
    expect(text).toContain("Rename Budget to Plan");
    expect(text).toContain("Unlock Plan");
    expect(text).toContain("Delete columns B–C on Plan");
    expect(text).toContain("Move row 4 to row 2 on Plan");
    expect(text).toContain("Delete the sheet Plan");
  });

  it("uses the copy's name and multi-letter columns when asking to reorganize a second scenario", () => {
    const input = {
      app: "plan",
      revision: 4,
      ops: [
        { op: "duplicateSheet", sheetId: "s", id: "sc", name: "Scenario" },
        { op: "moveSheet", sheetId: "sc", position: 1 },
        { op: "insertLines", axis: "column", start: 26, count: 3, sheetId: "sc" },
        { op: "lockSheet", sheetId: "sc", locked: true },
      ],
    };
    const shown = { title: "Costs", summary: undefined, sheets: new Map([["s", "Budget"]]) };
    const text = writeQuestion("app.workbook.edit", input, shown).options[0]?.description;
    expect(text).toContain("Duplicate Budget as Scenario");
    expect(text).toContain("Move Scenario to position 1");
    expect(text).toContain("Insert blank columns Z–AB on Scenario");
    expect(text).toContain("Lock Scenario. Any editor can unlock this sheet.");
  });

  it("are kept only for commands that exist", () => {
    const names = new Set(commands.map(({ name }) => name));
    expect(WORDED.filter((name) => !names.has(name))).toEqual([]);
  });

  it.each(WORDED)("never say undefined for %s, whatever input the AI model sent", (name) => {
    for (const input of [{}, null, "x", { load: 3, schedule: [] }]) {
      const { question, options } = writeQuestion(name, input, NONE);
      expect(`${question} ${options.map(({ description }) => description).join(" ")}`).not.toMatch(
        /undefined/u,
      );
    }
  });

  it("fall back to the plain question for an input the command's schema refuses", () => {
    expect(wordingOf("load.history.cancel", { id: 7 })).toBeUndefined();
    expect(wordingOf("load.history.cancel", { id: "run-1" })?.question).toBe(
      "Stop the history load run-1?",
    );
  });
});

describe("the words for home.set", () => {
  it("say what the metrics and the days become", () => {
    expect(
      wordingOf("home.set", {
        metrics: ["sales.net_revenue", "orders.count"],
        range: { unit: "week", count: 4, current: true },
      }),
    ).toEqual({
      question: "Change your Home?",
      allowing:
        "Shows sales.net_revenue and orders.count, in that order. Covers the last 4 completed weeks and this week so far. Only you see it. Takes effect straight away.",
    });
  });

  it("say what the defaults are when the person puts them back", () => {
    expect(wordingOf("home.set", { metrics: null, range: null })?.allowing).toBe(
      `Shows the workspace's metrics again. Covers the last ${String(DEFAULT_HOME_DAYS)} completed days again. Only you see it. Takes effect straight away.`,
    );
  });
});

describe("the question for app.set", () => {
  const shown = { title: "Weekly sales", summary: undefined };

  it("names the description when it is the one setting that changes", () => {
    const input = { app: "sales", description: "Sales by week." };
    expect(writeQuestion("app.set", input, shown)).toMatchObject({
      question: "Change the description of Weekly sales?",
      options: [
        { description: 'With description "Sales by week.". Takes effect straight away.' },
        { label: "Don't allow" },
      ],
    });
  });

  it("says a description goes, without showing null", () => {
    expect(writeQuestion("app.set", { app: "sales", description: null }, shown)).toMatchObject({
      question: "Remove the description of Weekly sales?",
      options: [{ description: "Takes effect straight away." }, { label: "Don't allow" }],
    });
  });

  it("still asks about the settings when several change", () => {
    const input = { app: "sales", title: "Weekly revenue", description: null };
    expect(writeQuestion("app.set", input, shown).question).toBe(
      "Change the settings of Weekly sales?",
    );
  });
});
