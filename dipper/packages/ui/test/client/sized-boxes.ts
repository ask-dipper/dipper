import { afterEach, beforeEach } from "bun:test";
import { MotionGlobalConfig } from "motion/react";

/** happy-dom lays nothing out, so every box a chart measures is this size. */
class SizedBox extends ResizeObserver {
  readonly #changed: ResizeObserverCallback;
  constructor(changed: ResizeObserverCallback) {
    super(changed);
    this.#changed = changed;
  }
  override observe(target: Element): void {
    const box = { inlineSize: 800, blockSize: 400 };
    this.#changed(
      [
        {
          target,
          contentRect: new DOMRect(0, 0, 800, 400),
          borderBoxSize: [box],
          contentBoxSize: [box],
          devicePixelContentBoxSize: [box],
        },
      ],
      this,
    );
  }
}

/** Gives every box in the file's tests a size, and charts no animation. */
export function drawChartsWhole(): void {
  const measured = window.ResizeObserver;
  beforeEach(() => {
    window.ResizeObserver = SizedBox;
    // happy-dom rejects a canceled animation, which no browser reports.
    MotionGlobalConfig.skipAnimations = true;
  });
  afterEach(() => {
    window.ResizeObserver = measured;
    MotionGlobalConfig.skipAnimations = false;
  });
}
