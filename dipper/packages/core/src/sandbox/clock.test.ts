import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { startClock } from "./clock.ts";
import { LIMITS } from "./limits.ts";

const limits = { ...LIMITS, ms: 100, waitMs: 200 };

describe("startClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts only the time outside waits, however they overlap", () => {
    const timeUp = vi.fn();
    const { onWait } = startClock(limits, timeUp);
    vi.advanceTimersByTime(60);
    const first = onWait();
    vi.advanceTimersByTime(50);
    const second = onWait();
    first();
    vi.advanceTimersByTime(60);
    second();
    vi.advanceTimersByTime(39);
    expect(timeUp).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(timeUp).toHaveBeenCalledOnce();
  });

  it("goes on during a wait once the waits add up to the most it leaves out", () => {
    const timeUp = vi.fn();
    const { onWait } = startClock(limits, timeUp);
    const first = onWait();
    vi.advanceTimersByTime(150);
    first();
    const second = onWait();
    vi.advanceTimersByTime(149);
    expect(timeUp).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(timeUp).toHaveBeenCalledOnce();
    second();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never starts again once the run has ended, even as a wait ends or begins", () => {
    const timeUp = vi.fn();
    const { onWait, end } = startClock(limits, timeUp);
    const ended = onWait();
    end();
    ended();
    onWait()();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(timeUp).not.toHaveBeenCalled();
  });
});
