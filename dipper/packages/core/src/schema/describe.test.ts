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

  it("leaves other problems and other inputs as they were", () => {
    const op = { op: "input.add", name: "Range!", input: { type: "date_range", default: 3 } };
    const said = describeErrors(AppOp, op);
    expect(said).toContain("/name must match pattern");
    expect(said).toContain("/input/default must be an object with operator set to");
    expect(refusal("many", "number")).toBe("/input/default must be number");
    expect(refusal({ operator: "in_last", count: 30, unit: "day" })).toBe("");
  });

  it("gives an example that works", () => {
    const [, first = "", second = ""] = /such as (.+) or (.+)$/u.exec(refusal("today")) ?? [];
    expect(refusal(JSON.parse(first))).toBe("");
    expect(refusal(JSON.parse(second))).toBe("");
  });
});

it.each<[unknown, string]>([
  [true, "/confirm must be true"],
  ["apply", '/confirm must be "apply"'],
])("names the one value a constant takes: %j", (allowed, said) => {
  const schema = Type.Object({ confirm: Type.Unsafe({ const: allowed }) });
  expect(describeErrors(schema, { confirm: "yes" })).toBe(said);
});
