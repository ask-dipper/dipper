import { describe, expect, it } from "bun:test";
import {
  parseRoutineReply,
  stripRoutineSummary,
  stripStreamingRoutineSummary,
} from "./routine-summary.ts";

describe("parseRoutineReply", () => {
  it("extracts tagged summaries and enforces allowQuiet", () => {
    const quietReply =
      'All 9 apps checked.\n\n<routine-summary quiet="true">All 9 apps healthy.</routine-summary>\n';
    expect(parseRoutineReply(quietReply, { recurring: true, allowQuiet: true })).toEqual({
      quiet: true,
      summary: "All 9 apps healthy.",
    });
    expect(parseRoutineReply(quietReply, { recurring: true, allowQuiet: false })).toEqual({
      quiet: false,
      summary: "All 9 apps healthy.",
    });

    const noisyReply =
      'Revenue spiked.\n<routine-summary quiet="false">Net revenue rose 18%.</routine-summary>';
    expect(parseRoutineReply(noisyReply, { recurring: true, allowQuiet: true })).toEqual({
      quiet: false,
      summary: "Net revenue rose 18%.",
    });
  });

  it("falls back to tag-stripped prose, truncates at 500 chars, and ignores one-offs", () => {
    const untagged =
      "Looked at [Net revenue](metric:sales.net_revenue): [$41,200](value:q1/0/sales.net_revenue).";
    expect(parseRoutineReply(untagged, { recurring: true, allowQuiet: true })).toEqual({
      quiet: false,
      summary: "Looked at Net revenue: $41,200.",
    });

    const longSummary = "x".repeat(600);
    const parsedLong = parseRoutineReply(`<routine-summary>${longSummary}</routine-summary>`, {
      recurring: true,
      allowQuiet: false,
    });
    expect(parsedLong.summary).toHaveLength(500);
    expect(parsedLong.summary?.endsWith("…")).toBe(true);

    expect(parseRoutineReply("   \n ", { recurring: true, allowQuiet: true })).toEqual({
      quiet: false,
      summary: null,
    });
    expect(
      parseRoutineReply('<routine-summary quiet="true">Ignored</routine-summary>', {
        recurring: false,
        allowQuiet: true,
      }),
    ).toEqual({ quiet: false, summary: null });
  });
});

describe("stripRoutineSummary and stripStreamingRoutineSummary", () => {
  it("strips complete tags without trimming ordinary text", () => {
    expect(stripRoutineSummary("Net revenue ")).toBe("Net revenue ");
    expect(
      stripRoutineSummary('All clear.\n\n<routine-summary quiet="true">OK</routine-summary>\n'),
    ).toBe("All clear.");
  });

  it("holds back partial opening prefixes while keeping legitimate less-than text", () => {
    expect(stripStreamingRoutineSummary("All clear.\n\n<")).toBe("All clear.\n\n");
    expect(stripStreamingRoutineSummary("All clear.\n\n<routine-sum")).toBe("All clear.\n\n");
    expect(stripStreamingRoutineSummary("All clear.\n\n<routine-summary>Half written")).toBe(
      "All clear.",
    );
    expect(stripStreamingRoutineSummary("Sales are < $50k today.")).toBe("Sales are < $50k today.");
  });
});
