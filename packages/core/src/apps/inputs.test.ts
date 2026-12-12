import { describe, expect, it } from "bun:test";
import { CommandError } from "../errors.ts";
import { inputValues } from "./inputs.ts";
import type { App } from "@dipper/contracts";

const APP: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    range: { type: "date_range", default: { operator: "in_current", unit: "month" } },
    channel: { type: "select", options: ["online", "wholesale"] },
    region: { type: "select", options: { dimension: "orders.region" } },
    floor: { type: "number", default: 100 },
  },
  layout: [],
};

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("inputValues", () => {
  it("validates a multiple selection and treats an empty list as clear", () => {
    const app: App = {
      ...APP,
      inputs: {
        channel: {
          type: "select",
          multiple: true,
          options: ["online", "in store"],
          default: ["online"],
        },
      },
    };
    expect(inputValues(app, {}, "monday")).toEqual({ channel: ["online"] });
    expect(inputValues(app, { channel: [] }, "monday")).toEqual({ channel: null });
    expect(inputValues(app, { channel: ["online", "in store"] }, "monday")).toEqual({
      channel: ["online", "in store"],
    });
    for (const channel of [["unknown"], ["online", "online"], "online"]) {
      expect(() => inputValues(app, { channel }, "monday")).toThrow(CommandError);
    }
  });

  it("takes each input's default, or null without one", () => {
    expect(inputValues(APP, {}, "monday")).toEqual({
      range: { operator: "in_current", unit: "month" },
      channel: null,
      region: null,
      floor: 100,
    });
  });

  it("takes the caller's values, and null clears a default", () => {
    const provided = {
      range: { operator: "in_last", count: 7, unit: "day", compare: "previous_period" },
      channel: "online",
      region: "West",
      floor: null,
    } as const;
    expect(inputValues(APP, provided, "monday")).toEqual(provided);
  });

  it.each([
    [{ nope: 1 }, "App sales has no input named nope."],
    [{ channel: "retail" }, "Input channel: retail isn't one of online, wholesale."],
    [{ channel: 1 }, "Input channel: choose one option, as text."],
    [{ floor: "100" }, "Input floor: needs a number."],
    [{ range: "this month" }, "Input range: "],
    [{ range: { operator: "is", unit: "week", values: ["2026-11-17"] } }, "Input range: "],
  ])("refuses %j", (provided, message) => {
    const error = thrownBy(() => inputValues(APP, provided, "monday"));
    expect(error).toBeInstanceOf(CommandError);
    expect(error instanceof CommandError ? error.code : undefined).toBe("invalid_input");
    expect(error instanceof Error ? error.message : "").toContain(message);
  });
});
