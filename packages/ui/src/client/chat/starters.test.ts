import { describe, expect, it } from "bun:test";
import { metricsToAsk, startersFor, type Where } from "./starters.ts";

const HOME: Where = { apps: [], metrics: [], skills: [], editor: false, dark: false, roll: 0 };
const WEEKLY = {
  title: "Weekly sales",
  components: ["Revenue by week", "Orders by channel"],
  dates: { value: { operator: "in_last", count: 8, unit: "week" } },
};

describe("the starters of an empty chat", () => {
  it("offers onboarding and data discovery without assuming a new workspace tracks sales", () => {
    expect(startersFor(HOME)).toEqual([
      "Help me get started with Dipper",
      "What data can I ask about?",
      "Anything unusual this week?",
      "Switch to dark mode",
    ]);
  });

  it("names one of the person's apps to open, a different one for a different roll", () => {
    const apps = ["Weekly sales", "Returns"];
    expect(startersFor({ ...HOME, apps })[0]).toBe(
      "Open Weekly sales and tell me how things are going",
    );
    expect(startersFor({ ...HOME, apps, roll: 0.99 })[0]).toBe(
      "Open Returns and tell me how things are going",
    );
  });

  it("asks for one of the person's metrics, and runs one of their skills", () => {
    const named = { ...HOME, metrics: ["Net revenue", "Return rate"], skills: ["weekly-review"] };
    expect(startersFor(named)).toEqual([
      "Help me get started with Dipper",
      "What was Net revenue last week?",
      "/weekly-review",
      "Switch to dark mode",
    ]);
    expect(startersFor({ ...named, roll: 0.15 })[1]).toBe("What was Return rate last week?");
  });

  it("also offers a tour or data discovery when apps and metrics exist", () => {
    const where = { ...HOME, apps: ["Stock"], metrics: ["Units"], skills: ["review-context"] };
    expect(startersFor(where)).toContain("Help me get started with Dipper");
    expect(startersFor({ ...where, roll: 0.5 })).toContain("What data can I ask about?");
  });

  it("runs a skill on an app where the page leaves room for one", () => {
    const open = { title: "Stock", components: [] };
    expect(startersFor({ ...HOME, open, skills: ["weekly-review"] })).toEqual([
      "Tell me how Stock is going",
      "/weekly-review",
      "Anything unusual this week?",
      "Switch to dark mode",
    ]);
  });

  it("names the open app, another period for its dates, and an edit for an editor", () => {
    expect(startersFor({ ...HOME, open: WEEKLY, editor: true })).toEqual([
      "Tell me how Weekly sales is going",
      "Show me last quarter",
      "I'd like to make a change to this app",
      "Switch to dark mode",
    ]);
  });

  it("names one of the app's components for a viewer, who gets no edit", () => {
    expect(startersFor({ ...HOME, open: WEEKLY })).toEqual([
      "Tell me how Weekly sales is going",
      "Show me last quarter",
      'Explain "Revenue by week"',
      "Switch to dark mode",
    ]);
  });

  it("offers no period on an app without a date input", () => {
    const open = { title: "Stock", components: ["On hand"] };
    expect(startersFor({ ...HOME, open })).toEqual([
      "Tell me how Stock is going",
      'Explain "On hand"',
      "Anything unusual this week?",
      "Switch to dark mode",
    ]);
    expect(
      startersFor({ ...HOME, open: { title: "Stock", components: [] }, editor: true }),
    ).toEqual([
      "Tell me how Stock is going",
      "I'd like to make a change to this app",
      "Anything unusual this week?",
      "Switch to dark mode",
    ]);
  });

  it("never offers the period the app already shows", () => {
    const shown = { operator: "in_last", count: 1, unit: "quarter", completed: true };
    const offered = [0, 0.15, 0.3, 0.99].map(
      (roll) => startersFor({ ...HOME, roll, open: { ...WEEKLY, dates: { value: shown } } })[1],
    );
    expect(offered).not.toContain("Show me last quarter");
    expect(new Set(offered)).toEqual(
      new Set(["Show me last month", "Show me the last 90 days", "Show me this year"]),
    );
  });

  it("offers light mode to someone looking at dark mode", () => {
    expect(startersFor({ ...HOME, dark: true }).at(-1)).toBe("Switch to light mode");
  });
});

describe("the metrics a starter may ask for", () => {
  const app = [{ id: "weekly-sales", title: "Weekly sales" }];
  const revenue = { title: "Net revenue", apps: app };
  const units = { title: "Units", apps: [] };
  const budget = { title: "Revenue budget", targetFor: "sales.net_revenue", apps: app };

  it("are the ones an app reads, never a target", () => {
    expect(metricsToAsk([revenue, units, budget])).toEqual(["Net revenue"]);
  });

  it("are any but targets when no app reads one", () => {
    expect(metricsToAsk([units, { ...budget, apps: [] }])).toEqual(["Units"]);
  });
});
