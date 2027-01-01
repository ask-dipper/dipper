import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { AppOp } from "@dipper/contracts";
import { describeErrors } from "./describe.ts";

/** What adding a date input that starts on this value is refused with. */
const refusal = (value: unknown, type = "date_range"): string =>
  describeErrors(AppOp, { op: "input.add", name: "range", input: { type, default: value } });

describe("a date default of the wrong shape", () => {
  it.each<[string, unknown]>([
    ["a phrase", "last_30_days"],
    ["a list", ["2026-01-01", "2026-02-01"]],
    ["another object", { preset: "last_30_days" }],
    ["an unknown operator", { operator: "last", count: 30, unit: "day" }],
  ])("is refused once, with the shape and an example, for %s", (_name, value) => {
    const said = refusal(value);
    expect(said).toStartWith(
      "/input/default must be an object with operator set to one of in_last, not_in_last, in_next, ",
    );
    expect(said).toEndWith(
      ', such as {"operator":"in_last","count":30,"unit":"day"} or {"operator":"between","start":"2026-11-01","end":"2026-11-30"}',
    );
    expect(said).not.toContain(";");
  });

  it("names only what its operator needs", () => {
    expect(refusal({ operator: "in_last", unit: "day" })).toBe(
      "/input/default must have required properties count",
    );
    expect(refusal({ operator: "between", start: "2026-11-01" })).toBe(
      "/input/default must have required properties end",
    );
  });
});

it("names the values a list takes, and only some of a long one", () => {
  const among = (values: string[]) =>
    describeErrors(Type.Object({ page: Type.Enum(values) }), { page: "nope" });
  expect(among(["home", "models"])).toBe("/page must be one of home, models");
  expect(among(Array.from({ length: 32 }, (_, n) => `i${String(n)}`))).toEndWith("i29, and 2 more");
});
