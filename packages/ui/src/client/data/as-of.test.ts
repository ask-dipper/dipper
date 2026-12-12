import { describe, expect, it, vi } from "bun:test";
import type { DatasetAnswer } from "../api.ts";
import { formatAsOf, pageAsOf } from "./as-of.ts";
import { LOADING, type Load } from "./load.ts";

const answer = (asOf?: string | null): Load<DatasetAnswer> => ({
  state: "loaded",
  value: {
    columns: [],
    current: { dates: null, rows: [], truncated: false },
    comparison: null,
    note: null,
    ...(asOf === undefined ? {} : { asOf }),
  },
});

const page = (...loads: Load<DatasetAnswer>[]) =>
  new Map(loads.map((load, index) => [String(index), load]));

describe("formatAsOf", () => {
  it("reuses the client's formats across rows, still checking the day and time zone each time", () => {
    const now = new Date("2026-11-08T08:00:00Z");
    const earlier = "2026-11-08T06:30:00Z";
    const zone = "America/Denver";
    const formats = vi.spyOn(Intl, "DateTimeFormat");
    try {
      expect(formatAsOf(earlier, zone, now)).toBe("Nov 7, 11:30 PM");
      expect(formatAsOf("2026-11-08T07:10:00Z", zone, now)).toBe("12:10 AM");
      formats.mockClear();
      expect(formatAsOf("2026-11-08T05:00:00Z", zone, now)).toBe("Nov 7, 10:00 PM");
      expect(formatAsOf("2026-11-08T07:50:00Z", zone, now)).toBe("12:50 AM");
      expect(formats).not.toHaveBeenCalled();
      expect(formatAsOf(earlier, "UTC", now)).toBe("6:30 AM");
      expect(formatAsOf(earlier, zone, now)).toBe("Nov 7, 11:30 PM");
    } finally {
      formats.mockRestore();
    }
  });
});

describe("pageAsOf", () => {
  it("waits for a dataset that is still loading, and skips one that failed", () => {
    const failed: Load<never> = { state: "failed", message: "Cube didn't answer." };
    expect(pageAsOf(page(answer("2026-11-10T11:00:00.000Z"), failed))).toBe(
      "2026-11-10T11:00:00.000Z",
    );
    expect(pageAsOf(page(answer("2026-11-10T11:00:00.000Z"), LOADING))).toBe(
      "2026-11-10T11:00:00.000Z",
    );
  });

  it("is unknown when no dataset has loaded, or when one loaded without knowing its time", () => {
    expect(pageAsOf(page())).toBeUndefined();
    expect(pageAsOf(page(LOADING))).toBeUndefined();
    expect(pageAsOf(page(answer("2026-11-10T11:00:00.000Z"), answer(null)))).toBeUndefined();
    expect(pageAsOf(page(answer("2026-11-10T11:00:00.000Z"), answer()))).toBeUndefined();
  });
});
