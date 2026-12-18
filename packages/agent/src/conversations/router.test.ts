import { describe, expect, it, vi } from "bun:test";
import type { Decider } from "@dipper/core";
import { routeTurnOne, type ModelRouterConfig } from "./router.ts";

const FAST_REF = { provider: "openrouter", modelId: "google/gemini-2.5-flash" };
const BASE: Omit<ModelRouterConfig, "decide" | "report"> = {
  fast: FAST_REF,
  fastName: "openrouter/google/gemini-2.5-flash",
  primaryName: "openrouter/anthropic/claude-sonnet-4-5",
  sampleRate: 1,
  threshold: 0.5,
};

function deciderReturning(probability: number): Decider {
  return vi.fn<Decider>().mockResolvedValue({
    ok: true,
    probabilities: { needs_frontier: probability },
  });
}

describe("routeTurnOne", () => {
  it("routes simple questions below the threshold to the fast model", async () => {
    const decide = deciderReturning(0.15);
    const report = vi.fn();
    const result = await routeTurnOne(
      { ...BASE, decide, report },
      { text: "What was our revenue yesterday?", role: "viewer" },
    );
    expect(result).toEqual({
      model: FAST_REF,
      record: {
        cohort: "routed",
        tier: "fast",
        model: BASE.fastName,
        baselineModel: BASE.primaryName,
        probability: 0.15,
      },
    });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });

  it("keeps complex requests at or above the threshold on the primary model", async () => {
    const decide = deciderReturning(0.85);
    const report = vi.fn();
    const result = await routeTurnOne(
      { ...BASE, decide, report },
      { text: "Rebuild the retention cube to exclude wholesale orders.", role: "developer" },
    );
    expect(result).toEqual({
      record: {
        cohort: "routed",
        tier: "primary",
        model: BASE.primaryName,
        baselineModel: BASE.primaryName,
        probability: 0.85,
      },
    });
    expect(result.model).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });

  it("assigns conversations outside sampleRate to the control cohort without calling Jev", async () => {
    const decide = deciderReturning(0.1);
    const report = vi.fn();
    const result = await routeTurnOne(
      { ...BASE, sampleRate: 0.5, random: () => 0.75, decide, report },
      { text: "What was our AOV yesterday?" },
    );
    expect(result).toEqual({
      record: {
        cohort: "control",
        tier: "primary",
        model: BASE.primaryName,
        baselineModel: BASE.primaryName,
      },
    });
    expect(decide).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it("fails safe to the primary model and reports when Jev gives no decision", async () => {
    const decide: Decider = vi.fn<Decider>().mockResolvedValue({ ok: false, reason: "timeout" });
    const report = vi.fn();
    const result = await routeTurnOne(
      { ...BASE, decide, report },
      { text: "What was our revenue yesterday?" },
    );
    expect(result).toEqual({
      record: {
        cohort: "routed",
        tier: "primary",
        model: BASE.primaryName,
        baselineModel: BASE.primaryName,
        fallback: true,
      },
    });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("stays on the primary model without calling Jev for empty, oversized, or unsupported-image messages", async () => {
    const decide = deciderReturning(0.1);
    const report = vi.fn();
    const empty = await routeTurnOne({ ...BASE, decide, report }, { text: "   " });
    expect(empty.record.tier).toBe("primary");
    expect(empty.record.fallback).toBe(true);
    const huge = await routeTurnOne({ ...BASE, decide, report }, { text: "x".repeat(4001) });
    expect(huge.record.tier).toBe("primary");
    expect(huge.record.fallback).toBe(true);
    const image = await routeTurnOne(
      { ...BASE, decide, report },
      { text: "What is in this screenshot?", hasImages: true, fastSeesImages: false },
    );
    expect(image.record.tier).toBe("primary");
    expect(image.record.fallback).toBe(true);
    expect(decide).not.toHaveBeenCalled();
  });
});
