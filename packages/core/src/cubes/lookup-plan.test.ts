import { describe, expect, it } from "bun:test";
import { typeKey } from "./lookup-plan.ts";

describe("typeKey", () => {
  it.each([
    ["varchar", "TEXT"],
    ["VARCHAR(255)", "string"],
    ["int8", "bigint"],
    ["NUMBER(38, 0)", "numeric(38,0)"],
  ])("reads %s and %s as one type", (a, b) => {
    expect(typeKey(a)).toBe(typeKey(b));
  });

  it.each([
    ["integer", "varchar"],
    ["numeric(38,0)", "numeric(38,2)"],
    ["bigint", "integer"],
  ])("tells %s from %s", (a, b) => {
    expect(typeKey(a)).not.toBe(typeKey(b));
  });
});
