import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { stubGlobal } from "../../../../../../../scripts/test/stubs.ts";
import { useTreeViewport } from "./use-viewport.ts";

it("observes a hidden tree just until it can fit, then fits only changes of size", () => {
  const container = document.createElement("div");
  const ref = { current: container };
  const rect = vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect());
  const disconnect = vi.fn();
  const observe = vi.fn();
  let resize: (() => void) | undefined;
  stubGlobal(
    "ResizeObserver",
    class Observer {
      constructor(callback: (entries: { contentRect: DOMRect }[]) => void) {
        resize = () => {
          callback([{ contentRect: container.getBoundingClientRect() }]);
        };
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  const { result, rerender } = renderHook(
    (width: number) =>
      useTreeViewport(
        ref,
        { nodes: [], edges: [], junctions: [], bounds: { width, height: 100 } },
        "page",
      ),
    { initialProps: 1000 },
  );
  expect(observe).toHaveBeenCalledOnce();
  rect.mockReturnValue(new DOMRect(0, 0, 536, 700));
  act(() => {
    resize?.();
  });
  expect(result.current.transform.zoom).toBe(0.5);
  expect(disconnect).toHaveBeenCalledOnce();
  rect.mockClear();
  rerender(1000);
  expect(rect).not.toHaveBeenCalled();
  rerender(2000);
  expect(result.current.transform.zoom).toBe(0.25);
  expect(observe).toHaveBeenCalledOnce();
  act(() => {
    result.current.zoomBy(2);
  });
  rerender(750);
  expect(result.current.transform.zoom).toBe(0.5);
  act(() => {
    result.current.fitToView(true);
  });
  expect(result.current.transform.zoom).toBeCloseTo(2 / 3);
  rerender(500);
  expect(result.current.transform.zoom).toBe(1);
});
