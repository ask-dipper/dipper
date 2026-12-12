import { describe, expect, it } from "bun:test";
import type { DatasetAnswer } from "../api.ts";
import { pageAsOf } from "./as-of.ts";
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
