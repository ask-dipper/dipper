import { describe, expect, it, vi } from "vitest";
import { CommandError } from "../errors.ts";
import { cubesIn, type ModelCube } from "../model/model.ts";
import { buildModelReach } from "../model/view-reach.ts";
import {
  incompatibleSplitProblems,
  isJoinPathError,
  translatedJoinError,
  type JoinErrorMeta,
} from "./join-error.ts";
import type { CubeQuery } from "./schema.ts";

const CALENDAR = `cubes:
  - name: calendar
    dimensions:
      - { name: day, type: time }
      - { name: day_of_week, type: string }
      - { name: is_weekend, type: boolean }
`;

const SALES = `cubes:
  - name: sales
    joins:
      - { name: calendar, relationship: many_to_one }
    measures:
      - { name: net_revenue, type: sum }
`;

const PAID_ADS = `cubes:
  - name: paid_ads
    joins:
      - { name: calendar, relationship: many_to_one }
    measures:
      - { name: spend, type: sum }
    dimensions:
      - { name: platform, type: string }
`;

const SCORECARD = `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes:
          - { name: spend, alias: total_ad_spend }
          - platform
      - join_path: calendar
        includes: [day, day_of_week, is_weekend]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
`;

const cubesFrom = (...texts: string[]): ModelCube[] =>
  texts.flatMap((text) => cubesIn("test.yml", text).map(({ cube }) => cube));

const REACH = buildModelReach(cubesFrom(CALENDAR, SALES, PAID_ADS), [{ text: SCORECARD }]);

const META: JoinErrorMeta = {
  cubes: [
    {
      name: "scorecard",
      measures: [
        { name: "scorecard.net_revenue" },
        { name: "scorecard.total_ad_spend" },
        { name: "scorecard.mer" },
      ],
      dimensions: [
        { name: "scorecard.platform" },
        { name: "scorecard.day" },
        { name: "scorecard.day_of_week" },
        { name: "scorecard.is_weekend" },
      ],
    },
    { name: "calendar", measures: [], dimensions: [{ name: "calendar.day" }] },
    { name: "sales", measures: [{ name: "sales.net_revenue" }], dimensions: [] },
    {
      name: "paid_ads",
      measures: [{ name: "paid_ads.spend" }],
      dimensions: [{ name: "paid_ads.platform" }],
    },
  ],
};

const VISIBLE = {
  measures: new Set(META.cubes.flatMap((c) => c.measures.map((m) => m.name))),
  dimensions: new Set(META.cubes.flatMap((c) => c.dimensions.map((d) => d.name))),
  cubes: new Set(META.cubes.map((c) => c.name)),
};

describe("isJoinPathError", () => {
  it("matches Cube's raw join-path error on both invalid_input and upstream CommandErrors", () => {
    expect(
      isJoinPathError(
        new CommandError("invalid_input", "Can't find join path to join 'paid_ads', 'sales'"),
      ),
    ).toBe(true);
    expect(
      isJoinPathError(
        new CommandError(
          "upstream",
          "Cube failed (500): Can't find join path to join 'paid_ads', 'calendar', 'sales'",
        ),
      ),
    ).toBe(true);
    expect(isJoinPathError(new CommandError("invalid_input", "Other error"))).toBe(false);
    expect(isJoinPathError(new Error("Can't find join path to join 'a', 'b'"))).toBe(false);
  });
});

describe("incompatibleSplitProblems", () => {
  it("explains grouping a multi-fact view by a one-fact dimension and suggests shared dimensions", () => {
    const problems = incompatibleSplitProblems(
      {
        measures: ["scorecard.net_revenue", "scorecard.total_ad_spend"],
        dimensions: ["scorecard.platform"],
        timeDimensions: [{ dimension: "scorecard.day", granularity: "day" }],
      },
      VISIBLE,
      REACH,
    );
    expect(problems).toEqual([
      "Can't group scorecard.net_revenue by scorecard.platform: scorecard.platform comes from paid_ads, which sales doesn't join. Split or filter it by shared dimensions instead: scorecard.day, scorecard.day_of_week, and scorecard.is_weekend.",
    ]);
  });

  it("explains filtering a derived cross-fact measure by a one-fact dimension", () => {
    const query: CubeQuery = {
      measures: ["scorecard.mer"],
      filters: [{ member: "scorecard.platform", operator: "equals", values: ["Meta"] }],
    };
    const problems = incompatibleSplitProblems(query, VISIBLE, REACH);
    expect(problems).toEqual([
      "Can't filter scorecard.mer by scorecard.platform: scorecard.platform comes from paid_ads, which sales doesn't join. Split or filter it by shared dimensions instead: scorecard.day, scorecard.day_of_week, and scorecard.is_weekend.",
    ]);
  });

  it("treats filters on measures as measures rather than dimensions", () => {
    const query: CubeQuery = {
      measures: ["scorecard.net_revenue"],
      filters: [{ member: "scorecard.total_ad_spend", operator: "gt", values: ["0"] }],
      dimensions: ["scorecard.platform"],
    };
    const problems = incompatibleSplitProblems(query, VISIBLE, REACH);
    expect(problems).toEqual([
      "Can't group scorecard.net_revenue by scorecard.platform: scorecard.platform comes from paid_ads, which sales doesn't join. Split or filter it by shared dimensions instead: scorecard.day, scorecard.day_of_week, and scorecard.is_weekend.",
    ]);
  });

  it("explains direct cross-cube queries and names visible shared dimension cubes", () => {
    const problems = incompatibleSplitProblems(
      {
        measures: ["sales.net_revenue", "paid_ads.spend"],
        dimensions: ["paid_ads.platform"],
      },
      VISIBLE,
      REACH,
    );
    expect(problems).toEqual([
      "Can't group sales.net_revenue by paid_ads.platform: paid_ads.platform comes from paid_ads, which sales doesn't join. Split or filter it by a shared dimension cube every fact joins (calendar) instead.",
    ]);
  });

  it("never leaks restricted shared dimensions that are absent from the caller's meta", () => {
    const restrictedVisible = {
      ...VISIBLE,
      dimensions: new Set(["scorecard.platform", "scorecard.day"]),
    };
    const problems = incompatibleSplitProblems(
      { measures: ["scorecard.mer"], dimensions: ["scorecard.platform"] },
      restrictedVisible,
      REACH,
    );
    expect(problems[0]).toContain("scorecard.day.");
    expect(problems[0]).not.toContain("day_of_week");
    expect(problems[0]).not.toContain("is_weekend");
  });
});

describe("translatedJoinError", () => {
  it("passes non-join errors through unchanged", async () => {
    const original = new CommandError("upstream", "Cube failed (500): syntax error");
    const readJoinReach = vi.fn( async () => Promise.resolve(REACH));
    await expect(
      translatedJoinError(
        original,
        { query: { measures: ["scorecard.mer"] }, readJoinReach },
        META,
      ),
    ).resolves.toBe(original);
    expect(readJoinReach).not.toHaveBeenCalled();
  });

  it("reads the join graph to explain which fact cannot reach a dimension", async () => {
    const readJoinReach = vi.fn( async () => Promise.resolve(REACH));
    const raw = new CommandError("upstream", "Can't find join path to join 'paid_ads', 'sales'");
    const result = await translatedJoinError(
      raw,
      {
        query: { measures: ["scorecard.net_revenue"], dimensions: ["scorecard.platform"] },
        readJoinReach,
      },
      META,
    );
    expect(readJoinReach).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ code: "invalid_input", cause: raw });
    expect(result instanceof Error ? result.message : "").toContain(
      "scorecard.platform comes from paid_ads, which sales doesn't join",
    );
  });

  it("provides a plain-words fallback when no client repo YAML is available", async () => {
    const raw = new CommandError(
      "upstream",
      "Cube failed (500): Can't find join path to join 'paid_ads', 'calendar', 'sales'",
    );
    const translated = await translatedJoinError(
      raw,
      {
        query: {
          measures: ["scorecard.net_revenue", "scorecard.total_ad_spend"],
          dimensions: ["scorecard.platform"],
        },
      },
      META,
    );
    expect(translated).toMatchObject({
      code: "invalid_input",
      cause: raw,
    });
    const message = translated instanceof Error ? translated.message : "";
    expect(message).toContain("scorecard.platform");
    expect(message).toContain("scorecard.net_revenue");
    expect(message).not.toContain("Can't find join path");
  });
});
