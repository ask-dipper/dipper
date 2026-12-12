// The chat panel's width handle (concept/chat.md): dragging it and the arrow keys on it set the
// width, the browser remembers it, and a drag doesn't redraw the panel until it ends.
import { fireEvent, render, screen } from "@testing-library/react";
import { Profiler, useRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { stubGlobal } from "../../../../../scripts/test/stubs.ts";
import * as kept from "../browser/stored.ts";
import { WIDTH_KEY } from "./width-math.ts";
import { WidthHandle, useWidth } from "./width.tsx";

let draws = 0;

/** A panel as the chat's draws it: the hook's width on the aside, and its handle inside. */
function Panel(): ReactNode {
  const panel = useRef<HTMLElement>(null);
  const { width, handle } = useWidth(panel);
  return (
    <Profiler
      id="panel"
      onRender={() => {
        draws += 1;
      }}
    >
      <aside ref={panel} aria-label="Ask Dipper" style={{ width }}>
        <WidthHandle {...handle} />
      </aside>
    </Profiler>
  );
}

const handle = (): HTMLElement => screen.getByRole("separator", { name: "Chat width" });
const panelWidth = (): string => screen.getByRole("complementary").style.width;
const stored = (): string | null => window.localStorage.getItem(WIDTH_KEY);
const aria = (name: string): number => Number(handle().getAttribute(name));

/** Makes the window `width` pixels wide and tells the page, as a browser does. */
function resizeWindow(width: number): void {
  stubGlobal("innerWidth", width);
  fireEvent(window, new Event("resize"));
}

beforeEach(() => {
  window.localStorage.clear();
  stubGlobal("innerWidth", 1600);
  draws = 0;
});

afterEach(() => {
  window.localStorage.clear();
});

describe("the chat width handle", () => {
  it("starts at 400 pixels and stores nothing until the width changes", () => {
    render(<Panel />);
    expect(panelWidth()).toBe("400px");
    expect(aria("aria-valuenow")).toBe(400);
    expect(aria("aria-valuemin")).toBe(320);
    expect(aria("aria-valuemax")).toBe(720);
    expect(stored()).toBeNull();
  });

  it("uses the width the browser stored", () => {
    window.localStorage.setItem(WIDTH_KEY, "560");
    render(<Panel />);
    expect(panelWidth()).toBe("560px");
    expect(aria("aria-valuenow")).toBe(560);
  });

  it("steps 24 pixels with the arrow keys, and remembers each step", () => {
    render(<Panel />);
    // The panel is on the right, so the left arrow widens it.
    fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    expect(panelWidth()).toBe("424px");
    expect(stored()).toBe("424");
    fireEvent.keyDown(handle(), { key: "ArrowRight" });
    fireEvent.keyDown(handle(), { key: "ArrowRight" });
    expect(panelWidth()).toBe("376px");
    expect(aria("aria-valuenow")).toBe(376);
    expect(stored()).toBe("376");
  });

  it("stops the arrow keys at the narrowest and widest", () => {
    window.localStorage.setItem(WIDTH_KEY, "710");
    render(<Panel />);
    fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    expect(panelWidth()).toBe("720px");
    expect(stored()).toBe("720");
  });

  it("follows a drag without redrawing the panel, and remembers the width once, when it ends", () => {
    render(<Panel />);
    const store = vi.spyOn(kept, "writeKept");
    const drawn = draws;
    fireEvent.pointerDown(handle(), { pointerId: 1, clientX: 1200 });
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1150 });
    expect(panelWidth()).toBe("450px");
    expect(aria("aria-valuenow")).toBe(450);
    expect(handle().hasAttribute("data-dragging")).toBe(true);
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1100 });
    expect(panelWidth()).toBe("500px");
    expect(draws).toBe(drawn);
    expect(store).not.toHaveBeenCalled();

    fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 1100 });
    expect(panelWidth()).toBe("500px");
    expect(aria("aria-valuenow")).toBe(500);
    expect(handle().hasAttribute("data-dragging")).toBe(false);
    expect(store).toHaveBeenCalledExactlyOnceWith(WIDTH_KEY, "500");
    expect(stored()).toBe("500");
    expect(draws).toBe(drawn + 1);

    // The drag is over: the pointer no longer moves the edge.
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 900 });
    expect(panelWidth()).toBe("500px");
  });

  it("keeps a live resize across other renders and a change in viewport width", () => {
    const { rerender } = render(<Panel />);
    fireEvent.pointerDown(handle(), { pointerId: 1, clientX: 1200 });
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1000 });
    rerender(<Panel />);
    expect(panelWidth()).toBe("600px");
    resizeWindow(900);
    expect(panelWidth()).toBe("540px");
    expect(aria("aria-valuenow")).toBe(540);
    fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 1000 });
    expect(stored()).toBe("540");
  });

  it("keeps a drag between the narrowest and widest", () => {
    render(<Panel />);
    fireEvent.pointerDown(handle(), { pointerId: 1, clientX: 1200 });
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 100 });
    expect(panelWidth()).toBe("720px");
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1500 });
    expect(panelWidth()).toBe("320px");
    fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 1500 });
    expect(stored()).toBe("320");
  });

  it("stops the browser's own handling of the press, so no text is selected", () => {
    render(<Panel />);
    expect(fireEvent.pointerDown(handle(), { pointerId: 1, clientX: 1200 })).toBe(false);
    expect(handle().className).toContain("touch-none");
  });

  it("puts the width back on Escape in the middle of a drag, and remembers nothing", () => {
    render(<Panel />);
    fireEvent.pointerDown(handle(), { pointerId: 1, clientX: 1200 });
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1000 });
    expect(panelWidth()).toBe("600px");
    fireEvent.keyDown(handle(), { key: "Escape" });
    expect(panelWidth()).toBe("400px");
    expect(aria("aria-valuenow")).toBe(400);
    expect(handle().hasAttribute("data-dragging")).toBe(false);

    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 900 });
    fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 900 });
    expect(panelWidth()).toBe("400px");
    expect(stored()).toBeNull();
  });

  it("puts the width back when the browser cancels the drag", () => {
    render(<Panel />);
    fireEvent.pointerDown(handle(), { pointerId: 1, clientX: 1200 });
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 1000 });
    fireEvent.pointerCancel(handle(), { pointerId: 1 });
    expect(panelWidth()).toBe("400px");
    expect(aria("aria-valuenow")).toBe(400);
    expect(stored()).toBeNull();
  });

  it("remembers nothing for a press that never moves", () => {
    render(<Panel />);
    fireEvent.pointerDown(handle(), { pointerId: 1, clientX: 1200 });
    fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 1200 });
    expect(stored()).toBeNull();
  });

  it("goes back to 400 pixels on a double-click", () => {
    window.localStorage.setItem(WIDTH_KEY, "560");
    render(<Panel />);
    fireEvent.doubleClick(handle());
    expect(panelWidth()).toBe("400px");
    expect(stored()).toBe("400");
  });

  it("follows the window as it narrows and widens, keeping the chosen width", () => {
    window.localStorage.setItem(WIDTH_KEY, "700");
    render(<Panel />);
    expect(panelWidth()).toBe("700px");
    resizeWindow(900);
    expect(aria("aria-valuemax")).toBe(540);
    expect(aria("aria-valuenow")).toBe(540);
    expect(panelWidth()).toBe("540px");
    resizeWindow(1600);
    expect(panelWidth()).toBe("700px");
    expect(stored()).toBe("700");
  });
});
