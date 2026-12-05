// The rules name only the draft kinds draft.preview shows: it refuses a dimension or a pipe draft
// (packages/core/src/commands/draft.ts), so the agent mustn't be sent there for one.
import { describe, expect, it } from "vitest";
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
  it("send several changes to one cube, its order, and chained metrics to cube.edit", () => {
    const text = rules();
    expect(text).toContain("use cube.edit and not one draft per member");
    expect(text).toContain("read the cube's file with cube.get");
    expect(text).toContain("run draft.preview with kind cube.edit");
  });
});
