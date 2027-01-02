import { expect, it } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { TooltipData } from "./chart-context.tsx";
import { useScheduledTooltip } from "./use-scheduled-tooltip.ts";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, writable: true });

const at = (index: number, sales: number): TooltipData => ({
  point: { sales },
  index,
  x: index * 10,
  yPositions: {},
});

/** The hook in a page, and the way to run one of its callbacks up to the next frame. */
async function tooltip() {
  const now: { hook?: ReturnType<typeof useScheduledTooltip> } = {};
  function Probe() {
    now.hook = useScheduledTooltip();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(<Probe />);
    await Promise.resolve();
  });
  const run = async (step: (hook: ReturnType<typeof useScheduledTooltip>) => void) => {
    await act(async () => {
      if (now.hook !== undefined) {
        step(now.hook);
      }
      await new Promise(requestAnimationFrame);
    });
    return now.hook?.tooltipData;
  };
  return run;
}

it("shows a row again after the keyboard or a marker moved the tooltip away from it", async () => {
  const run = await tooltip();
  const row = at(3, 40);
  const point = { ...row };
  expect(
    await run((hook) => {
      hook.scheduleTooltip(row);
    }),
  ).toBe(row);
  await run((hook) => {
    hook.setTooltipData(null);
  });
  expect(
    await run((hook) => {
      hook.scheduleTooltip(point);
    }),
  ).toBe(point);
});

it("shows a row's new values when its data is read again, and nothing new for the same row", async () => {
  const run = await tooltip();
  const old = at(3, 40);
  const fresh = at(3, 55);
  await run((hook) => {
    hook.scheduleTooltip(old);
  });
  expect(
    await run((hook) => {
      hook.scheduleTooltip({ ...old });
    }),
  ).toBe(old);
  expect(
    await run((hook) => {
      hook.scheduleTooltip(fresh);
    }),
  ).toBe(fresh);
});
