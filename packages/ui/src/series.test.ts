// The series colors have one source: core's dipper palette (packages/core/src/theme/palette.ts),
// which theme.get sends and core's tests validate. client/tokens.css repeats them as the
// --theme-series-* tokens, which draw before theme.get answers and outside an app (the avatar
// reads --theme-series-4). This test keeps the copy equal to the source, and the stylesheet's card
// equal to the chart background core checks the colors against.
import { CHART_BACKGROUNDS, chartVariables, PALETTES } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { tokens } from "../test/client/style-sources.ts";

const MODES = [
  ["light", ":root"],
  ["dark", ".dark"],
] as const;

describe("the stylesheet's series tokens", () => {
  const dipper = PALETTES.get("dipper");

  it.each(MODES)("equal core's dipper palette in %s mode", (mode, selector) => {
    expect(dipper).toBeDefined();
    const chart = dipper === undefined ? {} : chartVariables(dipper)[mode];
    const series = Object.fromEntries(
      [...tokens(selector)]
        .filter(([name]) => name.startsWith("--theme-series-"))
        .map(([name, value]) => [name.replace("--theme-series-", "--chart-"), value]),
    );
    expect(series).toEqual(chart);
  });

  it.each(MODES)("sit on the card core checks them against in %s mode", (mode, selector) => {
    expect(tokens(selector).get("--theme-card")).toBe(CHART_BACKGROUNDS[mode]);
  });
});
