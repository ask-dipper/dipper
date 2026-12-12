// A ResizeObserver for chart tests. happy-dom measures nothing, so a chart there has no size and
// draws no marks. A file's charts get a size with beforeEach(sizeCharts).
import { vi } from "bun:test";
import { stubGlobal } from "../../../../../scripts/test/stubs.ts";

/** Gives whatever it observes a 400 × 200 box, at once. */
class SizedObserver {
  readonly #callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback;
  }
  observe(target: Element): void {
    const contentRect = new DOMRectReadOnly(0, 0, 400, 200);
    const sizes = { borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] };
    this.#callback([{ target, contentRect, ...sizes }], this);
  }
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();
}

/** Gives every chart a test draws a size, until the next test. */
export function sizeCharts(): void {
  stubGlobal("ResizeObserver", SizedObserver);
}
