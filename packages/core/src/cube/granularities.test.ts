import { describe, expect, it } from "bun:test";
import { CommandError } from "../errors.ts";
import { refuseMissingGranularities } from "./granularities.ts";
import type { CubeQuery } from "./schema.ts";

const by = (granularity: "hour" | "minute_30" | "week_sunday"): CubeQuery => ({
  measures: ["orders.count"],
  timeDimensions: [{ dimension: "orders.ordered_at", granularity }],
});

describe("refuseMissingGranularities", () => {
  it("lets Cube's own granularities through for any time dimension", () => {
    expect(() => {
      refuseMissingGranularities(by("hour"), new Map([["orders.ordered_at", []]]));
    }).not.toThrow();
  });

  it("lets a custom granularity through when the model gives it to the dimension", () => {
    const model = new Map([["orders.ordered_at", ["minute_30", "week_sunday"]]]);
    expect(() => {
      refuseMissingGranularities(by("minute_30"), model);
      refuseMissingGranularities(by("week_sunday"), model);
    }).not.toThrow();
  });

  it("says how to add the minutes a dimension lacks", () => {
    expect(() => {
      refuseMissingGranularities(by("minute_30"), new Map([["orders.ordered_at", []]]));
    }).toThrow(
      new CommandError(
        "invalid_input",
        "orders.ordered_at has no minute_30 granularity in the Cube model. Add it to the dimension: granularities: [{ name: minute_30, interval: 30 minutes }].",
      ),
    );
  });

  it("names a custom week a dimension lacks", () => {
    expect(() => {
      refuseMissingGranularities(by("week_sunday"), new Map([["orders.ordered_at", []]]));
    }).toThrow("orders.ordered_at has no week_sunday granularity in the Cube model.");
  });
});
