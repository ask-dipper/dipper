// The glide on a page (concept/apps.md#layout), with the browser's animations and measurements
// stood in for: a component that moved slides from where it was, and a change in the layout's
// width and reduced motion move it with no glide, and a held component stays with the pointer.
import { render } from "@testing-library/react";
import { useRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter, stubGlobal } from "../../../../../../scripts/test/stubs.ts";
import { useGlide } from "./glide.ts";

type Rows = readonly { readonly id: string }[];

const rowsOf = (): Rows => [{ id: "a" }, { id: "b" }];

/** Where the test says each tile is, and how wide the layout is. */
let lefts: Record<string, number> = {};
let width = 1000;

const animate = vi.fn<
  (...args: Parameters<Element["animate"]>) => Pick<Animation, "playState" | "cancel">
>(() => ({ playState: "finished", cancel: vi.fn() }));

function Tiles({ rows, held }: { rows: Rows; held?: string }): ReactNode {
  const container = useRef<HTMLDivElement>(null);
  useGlide(container, rows, held);
  return (
    <div ref={container}>
      <div data-tile="a" />
      <div data-tile="b" />
    </div>
  );
}

beforeEach(() => {
  lefts = { a: 0, b: 508 };
  width = 1000;
  animate.mockClear();
  stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  Object.defineProperty(Element.prototype, "animate", { value: animate, configurable: true });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box(
    this: Element,
  ) {
    const id = this.getAttribute("data-tile");
    return id === null ? new DOMRect(0, 0, width, 300) : new DOMRect(lefts[id], 0, 492, 144);
  });
});
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "animate");
});

describe("useGlide", () => {
  it("slides each component that moved from where it was, and not on the first draw", () => {
    const { rerender } = render(<Tiles rows={rowsOf()} />);
    expect(animate).not.toHaveBeenCalled();
    lefts = { a: 508, b: 0 };
    rerender(<Tiles rows={rowsOf()} />);
    expect(animate.mock.calls).toEqual([
      [
        [{ transform: "translate(-508px, 0px)" }, { transform: "none" }],
        { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
      ],
      [
        [{ transform: "translate(508px, 0px)" }, { transform: "none" }],
        { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
      ],
    ]);
  });

  it("doesn't glide when the layout's width changed", () => {
    const { rerender } = render(<Tiles rows={rowsOf()} />);
    lefts = { a: 0, b: 408 };
    width = 800;
    rerender(<Tiles rows={rowsOf()} />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("leaves a held component with the pointer, and glides it from there once let go", () => {
    const { rerender, container } = render(<Tiles rows={rowsOf()} />);
    const held = container.querySelector<HTMLElement>('[data-tile="b"]');
    lefts = { a: 508, b: 0 };
    rerender(<Tiles rows={rowsOf()} held="b" />);
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [{ transform: "translate(-508px, 0px)" }, { transform: "none" }],
      expect.anything(),
    );
    animate.mockClear();
    // The pointer holds it 40 pixels from its place, by a transform the gesture set.
    held?.style.setProperty("transform", "translate(40px, 0px)");
    lefts = {
      a: 508,
      get b() {
        return held?.style.transform === "translate(40px, 0px)" ? 40 : 0;
      },
    };
    rerender(<Tiles rows={rowsOf()} />);
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [{ transform: "translate(40px, 0px)" }, { transform: "none" }],
      expect.anything(),
    );
  });

  it("doesn't glide for someone who asked for reduced motion", () => {
    const list = window.matchMedia("(prefers-reduced-motion: reduce)");
    spyOnGetter(list, "matches").mockReturnValue(true);
    vi.spyOn(window, "matchMedia").mockReturnValue(list);
    const { rerender } = render(<Tiles rows={rowsOf()} />);
    lefts = { a: 508, b: 0 };
    rerender(<Tiles rows={rowsOf()} />);
    expect(animate).not.toHaveBeenCalled();
  });
});
