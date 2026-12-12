import { describe, expect, it } from "bun:test";
import { formatDateTime, formatSingle, formatStamp } from "@dipper/contracts";

it("keeps the comma between a date and its time even when the locale adds 'at'", () => {
  const format = new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  });
  expect(formatDateTime(format, new Date("2026-11-22T10:29:00Z"))).toBe(
    "November 22, 2026, 10:29 AM",
  );
});

describe("formatStamp", () => {
  it("writes a date and time with its clock, on the clock it is written in", () => {
    expect(formatStamp("2026-11-22T10:29:50.000")).toBe("Nov 22, 2026, 10:29 AM");
    expect(formatStamp("2026-11-22 23:05:00")).toBe("Nov 22, 2026, 11:05 PM");
  });

  it("writes a day alone, or a time at midnight, as the day", () => {
    expect(formatStamp("2026-11-22")).toBe("Nov 22, 2026");
    expect(formatStamp("2026-11-22T00:00:00.000")).toBe("Nov 22, 2026");
  });
});

describe("formatSingle", () => {
  it("writes a time column's value with its clock", () => {
    const column = { name: "latest", title: "Latest", type: "time" as const };
    expect(formatSingle("2026-11-22T10:29:50.000", column)).toBe("Nov 22, 2026, 10:29 AM");
  });

  it("writes numbers, text, and empty cells as any cell", () => {
    const amount = { name: "a", title: "A", type: "number" as const, format: "currency" };
    const name = { name: "n", title: "N", type: "string" as const };
    expect(formatSingle(1204, amount, { decimals: 0 })).toBe("$1,204");
    expect(formatSingle("Ada", name)).toBe("Ada");
    expect(formatSingle(null, name)).toBe("–");
  });
});
