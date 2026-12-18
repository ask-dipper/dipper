import { describe, expect, it } from "bun:test";
import { parse } from "yaml";
import { checkApp } from "./check.ts";

/** The spec's example app (concept/apps.md), adapted to the fixture's Cube model. */
const WEEKLY_SALES = `
id: weekly-sales
title: Weekly sales
inputs:
  range:
    type: date_range
    default: { operator: in_last, count: 8, unit: week, completed: true, compare: previous_period }
  channel:
    type: select
    options: { dimension: orders.channel }
datasets:
  totals:
    measures: [orders.net_revenue, orders.count]
    timeDimension: { dimension: orders.ordered_at, dateRange: $range }
    filters: [{ member: orders.channel, operator: equals, values: [$channel] }]
    compare: true
  revenue_weekly:
    measures: [orders.net_revenue]
    timeDimension: { dimension: orders.ordered_at, granularity: week, dateRange: $range }
layout:
  - { id: rev, type: kpi, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.net_revenue }
  - { id: ord, type: kpi, at: { x: 6, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }
  - { id: rev_trend, type: line, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: revenue_weekly, x: orders.ordered_at, y: [orders.net_revenue] }
  - { id: vs_budget, type: kpi, at: { x: 8, y: 8, w: 4, h: 8 }, dataset: totals, field: orders.net_revenue, compare: { field: orders.count, label: orders }, requires: [budget] }
  - { id: notes, type: markdown, at: { x: 8, y: 16, w: 4, h: 14 }, text: Read me. }
`;

function problems(yaml: string, weekStart: "monday" | "sunday" = "monday") {
  const checked = checkApp(parse(yaml), weekStart);
  return checked.ok ? [] : checked.problems;
}

/** The example with one piece of text replaced. */
function variant(from: string, to: string): string {
  if (!WEEKLY_SALES.includes(from)) {
    throw new Error(`The example has no ${from}.`);
  }
  return WEEKLY_SALES.replace(from, to);
}

describe("checkApp", () => {
  it("accepts the spec's example app", () => {
    expect(checkApp(parse(WEEKLY_SALES), "monday")).toMatchObject({
      ok: true,
      app: { id: "weekly-sales", datasets: { totals: { compare: true } } },
    });
  });

  it("accepts a layout that one component fills", () => {
    const fill = `id: book\ntitle: Book\ndatasets: { t: { measures: [orders.count] } }\nlayout: { fill: { id: t, type: table, dataset: t } }\n`;
    expect(problems(fill)).toEqual([]);
    expect(
      problems(fill.replace("type: table", "type: table, at: { x: 0, y: 0, w: 12, h: 22 }")),
    ).toEqual(["t fills the page, so it takes no at."]);
  });

  it("accepts a section with a one-line title, and refuses one without", () => {
    const titled = (title: string): string =>
      `id: book\ntitle: Book\nlayout:\n  - { id: top, type: section, at: { x: 0, y: 0, w: 12, h: 3 }${title} }\n`;
    expect(problems(titled(", title: Sales by channel"))).toEqual([]);
    expect(problems(titled(""))).not.toEqual([]);
    expect(problems(titled(', title: " Sales"'))).not.toEqual([]);
    expect(problems(titled(", title: Sales, dataset: totals"))).not.toEqual([]);
  });

  describe("dynamic summaries", () => {
    const withSummary = (settings: string) =>
      `${WEEKLY_SALES}  - { id: brief, type: dynamic_summary, at: { x: 0, y: 30, w: 12, h: 10 }, prompt: Explain changes, ${settings} }\n`;

    it("accepts several summaries without using one as another's source", () => {
      const app = withSummary("context: [rev, ord], fixed: { channel: Store, range: null }");
      expect(
        problems(
          `${app}  - { id: recap, type: dynamic_summary, at: { x: 0, y: 40, w: 12, h: 10 }, prompt: Explain trends }\n`,
        ),
      ).toEqual([]);
    });

    it.each(["unknown", "notes", "brief"])("refuses a selection that includes %s", (id) => {
      expect(problems(withSummary(`context: [ord, ${id}]`))).toEqual([
        `Summary brief: ${id} isn't a component that reads a dataset.`,
      ]);
    });

    it("doesn't treat a fixed input named type as a component", () => {
      const app = withSummary("fixed: { type: custom }").replace(
        "inputs:\n",
        "inputs:\n  type: { type: select, options: [custom] }\n",
      );
      expect(problems(app)).toEqual([]);
    });

    it("checks fixed values against the app's inputs and week start", () => {
      expect(problems(withSummary("fixed: { missing: null }"))).toEqual([
        "Summary brief: App weekly-sales has no input named missing.",
      ]);
      expect(problems(withSummary("fixed: { channel: 3 }"))).toEqual([
        "Summary brief: Input channel: choose one option, as text.",
      ]);
      const app = withSummary(
        "fixed: { range: { operator: is, unit: week, values: [2026-01-04] } }",
      );
      expect(problems(app, "sunday")).toEqual([]);
      expect(problems(app, "monday")).toEqual([
        "Summary brief: Input range: 2026-01-04 isn't the first day of a week.",
      ]);
    });
  });

  it("refuses a component that reaches past the 12th column", () => {
    expect(problems(variant("x: 0, y: 8, w: 8", "x: 6, y: 30, w: 8"))).toEqual([
      "rev_trend reaches past the 12th column: x 6 + w 8 is more than 12.",
    ]);
  });

  it("refuses components that overlap", () => {
    expect(problems(variant("x: 8, y: 16, w: 4, h: 14", "x: 8, y: 10, w: 4, h: 14"))).toEqual([
      "notes overlaps vs_budget. The next free y below vs_budget in these columns is 16. Leave out x and y to have it placed.",
    ]);
  });

  it("needs a place on every component on the grid", () => {
    expect(problems(variant("at: { x: 6, y: 0, w: 6, h: 8 }, ", ""))).toEqual([
      "ord needs an at: its x, y, w and h on the grid.",
    ]);
  });

  it("refuses two components with one id", () => {
    expect(problems(variant("id: ord,", "id: rev,"))).toEqual([
      "More than one component has the id rev.",
    ]);
  });

  it("checks that components read declared datasets and their fields", () => {
    expect(problems(variant("dataset: revenue_weekly,", "dataset: weekly,"))).toEqual([
      "rev_trend reads dataset weekly, which the app doesn't declare.",
    ]);
    expect(problems(variant("y: [orders.net_revenue]", "y: [orders.count]"))).toEqual([
      "rev_trend shows orders.count, which dataset revenue_weekly doesn't have.",
    ]);
  });

  it("accepts number formats, and refuses a malformed one or one for a field not shown", () => {
    const kpi = "field: orders.net_revenue }";
    expect(problems(variant(kpi, "field: orders.net_revenue, format: { decimals: 0 } }"))).toEqual(
      [],
    );
    const y = "y: [orders.net_revenue] }";
    const chart = (formats: string): string => variant(y, `y: [orders.net_revenue], ${formats} }`);
    expect(
      problems(
        chart(
          "format: { style: currency, compact: true }, formats: { orders.net_revenue: { decimals: 1 } }",
        ),
      ),
    ).toEqual([]);
    expect(problems(chart("formats: { orders.count: { compact: true } }"))).toEqual([
      "rev_trend sets a format for orders.count, which it doesn't show. It shows: orders.net_revenue.",
    ]);
    expect(problems(chart("format: { decimals: 9 }"))).not.toEqual([]);
    expect(problems(chart("format: { style: dollars }"))).not.toEqual([]);
  });

  it("lets a KPI show its dates, and no other kind", () => {
    const kpi = "field: orders.net_revenue }";
    expect(problems(variant(kpi, "field: orders.net_revenue, dates: true }"))).toEqual([]);
    expect(problems(variant(kpi, "field: orders.net_revenue, dates: yesterday }"))).not.toEqual([]);
    const y = "y: [orders.net_revenue] }";
    expect(problems(variant(y, "y: [orders.net_revenue], dates: true }"))).not.toEqual([]);
  });

  it("accepts a label for a measure a chart draws, and refuses one for a field not shown", () => {
    const y = "y: [orders.net_revenue] }";
    const chart = (labels: string): string => variant(y, `y: [orders.net_revenue], ${labels} }`);
    expect(problems(chart("labels: { orders.net_revenue: Net sales }"))).toEqual([]);
    expect(problems(chart("labels: { orders.count: Orders }"))).toEqual([
      "rev_trend sets a label for orders.count, which it doesn't show. It shows: orders.net_revenue.",
    ]);
    expect(problems(chart('labels: { orders.net_revenue: "" }'))).not.toEqual([]);
  });

  it("accepts reference lines on a chart, and refuses one of a measure it doesn't draw", () => {
    const y = "y: [orders.net_revenue] }";
    const chart = (lines: string): string =>
      variant(y, `y: [orders.net_revenue], reference_lines: ${lines} }`);
    expect(
      problems(chart("[{ value: 50000, label: Target, color: good }, { how: median }]")),
    ).toEqual([]);
    expect(problems(chart("[{ how: average, of: orders.count }]"))).toEqual([
      "rev_trend draws a reference line of orders.count, which it doesn't show. It shows: orders.net_revenue.",
    ]);
    expect(problems(chart("[{ value: 1, how: median }]"))).not.toEqual([]);
  });

  it("takes reference lines on charts only", () => {
    const kpi = "field: orders.count }";
    expect(
      problems(variant(kpi, "field: orders.count, reference_lines: [{ value: 1 }] }")),
    ).not.toEqual([]);
  });

  it.each(["line", "bar", "stacked_bar", "area", "stacked_area"])(
    "rejects extra grouping dimensions for a %s chart",
    (type) => {
      const app = variant(
        "  revenue_weekly:\n",
        "  revenue_weekly:\n    dimensions: [orders.channel, orders.score]\n",
      ).replace("type: line", `type: ${type}`);
      expect(problems(app)).toEqual([
        "rev_trend supports at most two grouping dimensions (x and one series split).",
      ]);
      expect(problems(app.replace("x: orders.ordered_at, ", ""))).toEqual([
        "rev_trend supports at most two grouping dimensions (x and one series split).",
      ]);
    },
  );

  it.each(["stacked_bar", "stacked_area"])(
    "accepts percent: true on %s, and refuses y_axis or reference_lines alongside it",
    (type) => {
      const stacked = variant(
        "type: line, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: revenue_weekly, x: orders.ordered_at, y: [orders.net_revenue]",
        `type: ${type}, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: revenue_weekly, x: orders.ordered_at, y: [orders.net_revenue], percent: true`,
      );
      expect(problems(stacked)).toEqual([]);
      expect(
        problems(stacked.replace("percent: true", "percent: true, y_axis: { min: 0, max: 1 }")),
      ).toEqual([
        "rev_trend is 100% stacked, which fixes its value axis to 0%–100% and takes no y_axis. Remove percent, or its y_axis.",
      ]);
      expect(
        problems(
          stacked.replace("percent: true", "percent: true, reference_lines: [{ value: 1 }]"),
        ),
      ).toEqual([
        "rev_trend is 100% stacked, which draws no reference lines. Remove percent, or its reference_lines.",
      ]);
    },
  );

  it.each(["line", "bar", "area"])("refuses percent: true on a %s chart", (type) => {
    const chart = variant(
      "type: line, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: revenue_weekly, x: orders.ordered_at, y: [orders.net_revenue]",
      `type: ${type}, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: revenue_weekly, x: orders.ordered_at, y: [orders.net_revenue], percent: true`,
    );
    expect(problems(chart)).toEqual([
      `rev_trend is a ${type} chart, which can't be 100% stacked. Make it a stacked_bar or stacked_area chart, or remove percent.`,
    ]);
  });

  it("requires chart y to name measures rather than grouping dimensions", () => {
    expect(problems(variant("y: [orders.net_revenue]", "y: [orders.ordered_at]"))).toEqual([
      "rev_trend's y must name measures in dataset revenue_weekly: orders.ordered_at.",
    ]);
  });

  it("requires chart x to be a grouped field, not a measure or date filter", () => {
    expect(problems(variant("x: orders.ordered_at", "x: orders.net_revenue"))).toEqual([
      "rev_trend's x must name a grouping dimension in dataset revenue_weekly.",
    ]);
    expect(problems(variant("granularity: week, dateRange: $range", "dateRange: $range"))).toEqual([
      "rev_trend's x must name a grouping dimension in dataset revenue_weekly.",
    ]);
  });

  it("accepts one split and does not count a date filter as a grouping dimension", () => {
    const app = variant(
      "  revenue_weekly:\n",
      "  revenue_weekly:\n    dimensions: [orders.channel]\n",
    );
    expect(problems(app)).toEqual([]);
    expect(problems(app.replace("x: orders.ordered_at, ", ""))).toEqual([]);
    expect(
      problems(
        app.replace("granularity: week, ", "").replace("x: orders.ordered_at", "x: orders.channel"),
      ),
    ).toEqual([]);
  });

  it("checks that datasets read inputs of the right type", () => {
    expect(
      problems(
        variant("granularity: week, dateRange: $range", "granularity: week, dateRange: $channel"),
      ),
    ).toEqual(["Dataset revenue_weekly's dateRange, $channel, isn't a date_range input."]);
    expect(problems(variant("values: [$channel]", "values: [$range]"))).toEqual([
      "Dataset totals's filter value $range needs .start or .end, since range is a date range.",
    ]);
    expect(problems(variant("values: [$channel]", "values: [$channel.start]"))).toEqual([
      "Dataset totals's filter value $channel.start takes no .start, since channel isn't a date range.",
    ]);
    expect(problems(variant("values: [$channel]", "values: [$region]"))).toEqual([
      "Dataset totals's filter value $region doesn't name an input.",
    ]);
    expect(problems(variant("values: [$channel]", "values: [$range.end, online, 3]"))).toEqual([]);
  });

  it("needs a date range on a dataset that compares", () => {
    expect(
      problems(
        variant(
          "timeDimension: { dimension: orders.ordered_at, dateRange: $range }",
          "dimensions: [orders.channel]",
        ),
      ),
    ).toEqual(["Dataset totals compares periods, so its timeDimension needs a dateRange."]);
  });

  it("checks inputs' defaults, with the client's week start", () => {
    const periods = variant(
      "{ operator: in_last, count: 8, unit: week, completed: true, compare: previous_period }",
      "{ operator: is, unit: week, values: [2026-11-15] }",
    );
    expect(problems(periods)).toEqual(["Input range: 2026-11-15 isn't the first day of a week."]);
    expect(problems(periods, "sunday")).toEqual([]);
    expect(
      problems(
        variant(
          "options: { dimension: orders.channel }",
          "options: [online, wholesale]\n    default: retail",
        ),
      ),
    ).toEqual(["Input channel's default, retail, isn't one of its options."]);
  });

  it("refuses names that can't be referenced", () => {
    expect(
      problems(
        variant(
          "  revenue_weekly:\n",
          "  Extra: { measures: [orders.count] }\n  revenue_weekly:\n",
        ),
      ),
    ).toEqual([
      "Dataset name Extra needs lowercase letters, digits, and underscores, starting with a letter.",
    ]);
  });

  it("says which parts aren't supported yet instead of failing the schema", () => {
    const later = variant(
      "  revenue_weekly:\n",
      "  budget:\n    source: provisional\n    sql: SELECT 1\n  revenue_weekly:\n",
    ).replace(
      "  channel:\n",
      "  assumptions:\n    type: table\n    columns: { month: date }\n  channel:\n",
    );
    expect(problems(later)).toEqual([
      "Input assumptions is a table, which Dipper doesn't support yet.",
      "Dataset budget uses source: provisional, which Dipper doesn't support yet.",
    ]);
    expect(
      problems(
        "id: book\ntitle: Book\nlayout: { fill: { id: book, type: custom, component: workbook } }\n",
      ),
    ).toEqual([
      "Custom components aren't supported yet. Use kpi, line, bar, stacked_bar, area, stacked_area, combo, scatter, sankey, driver_tree, table, markdown, dynamic_summary, or section.",
    ]);
  });

  describe("derived datasets", () => {
    /** The example with a derived dataset declared last, and a chart of a column it works out. */
    const derived = (sql: string) =>
      // Joined, not replaced, since a replacement reads $$ and $' as patterns.
      `${WEEKLY_SALES.split("layout:\n").join(`  share:\n    source: derived\n    sql: ${JSON.stringify(sql)}\nlayout:\n`)}  - { id: shares, type: bar, at: { x: 0, y: 30, w: 8, h: 16 }, dataset: share, x: orders.ordered_at, y: [part] }
  - { id: best, type: kpi, at: { x: 8, y: 30, w: 4, h: 16 }, dataset: share, field: part }
`;

    it("accepts SQL over datasets declared above, reading inputs", () => {
      const sql =
        "SELECT orders_ordered_at, orders_net_revenue / t.orders_net_revenue AS part FROM revenue_weekly, totals AS t WHERE orders_ordered_at >= $range.start AND orders_ordered_at < $range.end AND $channel IS NOT NULL";
      expect(checkApp(parse(derived(sql)), "monday")).toMatchObject({
        ok: true,
        app: { datasets: { share: { source: "derived", sql } } },
      });
    });

    it("accepts compare: true when a dataset it reads has a dateRange, through a derived one too", () => {
      const compared = variant(
        "layout:\n",
        "  share:\n    source: derived\n    sql: SELECT * FROM revenue_weekly\n    compare: true\n  again:\n    source: derived\n    sql: SELECT * FROM share\n    compare: true\nlayout:\n",
      );
      expect(problems(compared)).toEqual([]);
    });

    it("refuses compare: true when no dataset it reads has a dateRange", () => {
      const undated = variant(
        "layout:\n",
        "  flat:\n    measures: [orders.count]\n  share:\n    source: derived\n    sql: SELECT * FROM flat\n    compare: true\nlayout:\n",
      );
      expect(problems(undated)).toEqual([
        "Dataset share compares periods, so a dataset it reads needs a timeDimension with a dateRange.",
      ]);
    });

    it("needs SQL and nothing a Cube dataset has", () => {
      const noSql = variant("layout:\n", "  share:\n    source: derived\nlayout:\n");
      expect(problems(noSql)[0]).toContain("/datasets/share");
      const both = variant(
        "layout:\n",
        "  share:\n    source: derived\n    sql: SELECT 1 FROM totals\n    measures: [orders.count]\nlayout:\n",
      );
      expect(problems(both)[0]).toContain("/datasets/share");
    });

    it("refuses SQL that names a dataset declared at or below it", () => {
      const above = variant(
        "  revenue_weekly:\n",
        "  share:\n    source: derived\n    sql: SELECT * FROM totals JOIN Revenue_Weekly ON true\n  revenue_weekly:\n",
      );
      expect(problems(above)).toEqual([
        "Dataset share's SQL names revenue_weekly, which is declared below it. A derived dataset reads only datasets declared above it; move revenue_weekly up, or rename the column or alias in the SQL.",
      ]);
      expect(problems(derived("SELECT 1 AS share FROM totals"))).toEqual([
        "Dataset share's SQL names share, its own name. Rename the dataset, or the column or alias in the SQL.",
      ]);
    });

    it("needs an upstream, and doesn't count a name in text, a comment, or part of a word", () => {
      const sql =
        "SELECT 'totals' AS a, 1 AS totals_b /* revenue_weekly */ -- totals\n, $$ totals $$ AS c";
      expect(problems(derived(sql))).toEqual([
        "Dataset share is derived, so its SQL needs to read a dataset declared above it, by its name.",
      ]);
      expect(problems(derived('SELECT * FROM "totals"'))).toEqual([]);
    });

    it("checks that the SQL reads declared inputs, with .start or .end only on a date range", () => {
      const sql =
        "SELECT * FROM totals WHERE $nope = 1 AND $range IS NULL AND $channel.start = '$other' AND $range.middle > 1 AND $RANGE.end > $range.start";
      expect(problems(derived(sql))).toEqual([
        "Dataset share's SQL reads $nope, which doesn't name an input.",
        "Dataset share's SQL reads $range, which needs .start or .end, since range is a date range.",
        "Dataset share's SQL reads $channel.start, which takes no .start, since channel isn't a date range.",
        "Dataset share's SQL reads $range.middle, which needs .start or .end, since range is a date range.",
      ]);
    });

    it("still checks that a component on a Cube dataset shows a field it has", () => {
      expect(problems(variant("field: orders.count", "field: part"))).toEqual([
        "ord shows part, which dataset totals doesn't have.",
      ]);
    });
  });

  it("accepts a lock and an archive note, and refuses malformed ones", () => {
    const withLine = (line: string) =>
      problems(variant("title: Weekly sales", `title: Weekly sales\n${line}`));
    expect(withLine("locked: true")).toEqual([]);
    expect(withLine("archived: { by: maya@acme.com, at: 2026-11-18T14:00:00.000Z }")).toEqual([]);
    expect(withLine("locked: sometimes")[0]).toContain("/locked");
    expect(withLine("archived: true")[0]).toContain("/archived");
    expect(withLine("archived: { by: maya@acme.com, at: last week }")[0]).toContain("/archived/at");
  });

  it("needs a visibility, and groups only on a restricted app", () => {
    const access = (value: string) =>
      problems(variant("title: Weekly sales", `title: Weekly sales\naccess: ${value}`));
    expect(access("{ groups: [finance] }")[0]).toContain("/access");
    expect(access("{ visibility: workspace, groups: [finance] }")).toEqual([
      "Everyone who can sign in sees a workspace app, so it lists no groups. Remove groups, or make it restricted.",
    ]);
    expect(access("{ visibility: restricted, groups: [everyone] }")).toEqual([
      "To share the app with everyone, use access: { visibility: workspace } instead of the everyone group.",
    ]);
  });
});
