// Each write command's own words: found in one registry, and only for an input its schema accepts.
import { commands, DEFAULT_HOME_DAYS } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { WORDED, wordingOf, writeQuestion } from "./wordings.ts";

const NONE = { title: undefined, summary: undefined };

describe("a write's own words", () => {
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
