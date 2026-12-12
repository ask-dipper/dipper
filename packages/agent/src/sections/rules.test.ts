// The rules name only the draft kinds draft.preview shows: it refuses a dimension or a pipe draft
// (packages/core/src/commands/draft.ts), so the agent mustn't be sent there for one.
import { describe, expect, it } from "bun:test";
import { rules } from "./rules.ts";

describe("draft rules", () => {
  it("send no dimension or pipe draft to draft.preview", () => {
    const shown = /[^.\n]*is shown with draft\.preview/.exec(rules())?.[0];
    expect(shown).toBeDefined();
    expect(shown).not.toMatch(/dimension|pipe/);
    expect(rules()).toContain("A dimension or pipe draft has no preview: draft.get shows it");
  });
});

describe("the rules for the calendar cube", () => {
  it("say to group by its fields, to share it between daily facts, and never to write its join", () => {
    const text = rules();
    expect(text).toContain("Every model has a calendar cube, one row per day");
    expect(text).toContain("group by the calendar's fields, such as calendar.day_of_week");
    expect(text).toContain("calendar as the shared dimension");
    expect(text).toContain("Never write, change, or remove a cube's join to the calendar");
    expect(text).toContain("set its date with cube.change and date");
  });
});

describe("the rules for asking the person", () => {
  it("send several like changes through one question, and never ask in words first", () => {
    const text = rules();
    expect(text).toContain("call ask_together once with every call");
    expect(text).toContain("Dipper's question is the only one");
    expect(text).not.toContain("publish a draft only when the person says to");
  });
});

describe("the rules for a cube's file", () => {
  it("send any change to a cube's file, and a remove, to cube.edit, with every warning", () => {
    const text = rules();
    expect(text).toContain("cube.edit changes anything in the file of a cube the model has");
    expect(text).toContain("to remove a metric, a dimension, or a segment");
    expect(text).toContain("every warning");
    expect(text).not.toMatch(/(metric|segment|dimension)\.remove|dimension\.get/);
    expect(text).toContain("read the file with cube.get");
    expect(text).toContain("run draft.preview with kind cube.edit");
    expect(text).toContain("say how far each number moves and over which period");
  });
});

describe("the rules for metric tags, app edits, and plain confirmations", () => {
  it("avoid blindly obeying auto-tagged metrics that clash with the page or minting model metrics for an app card", () => {
    const text = rules();
    expect(text).toContain("quietly auto-tagged inside a larger phrase");
    expect(text).toContain("Match the app's existing date basis and datasets");
    expect(text).toContain("lead with a plain yes or no and the plain-English formula");
  });
});

describe("the rules for an app's datasets", () => {
  it("prefer a published segment over repeating its filter, and say which one is used", () => {
    const text = rules();
    expect(text).toContain("put it in the dataset's segments instead of repeating its filter");
    expect(text).toContain("say which segment the dataset uses");
    expect(text).not.toContain("add filtered cut datasets for segments");
  });
});

describe("the rules for dbt model files", () => {
  it("send existing models and open drafts to dbt.get + dbt.edit, and new models to dbt.draft", () => {
    const text = rules();
    expect(text).toContain("Change an existing model or an open draft with dbt.get then dbt.edit");
    expect(text).toContain("use dbt.draft for a new model");
    expect(text).not.toContain("dbt.draft replaces the whole file");
  });
});

describe("the rules for 100% stacked charts and app.check notes", () => {
  it("tell the agent how to choose percent: true and to read app.check fallback notes", () => {
    const text = rules();
    expect(text).toContain("set percent: true for a 100% stacked bar");
    expect(text).toContain("set percent: true for a 100% stacked area");
    expect(text).toContain("If note is present, the chart fell back from what was asked");
  });
});
