import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import { useRef, useState, type ReactNode } from "react";
import { ResizeCorner } from "./resize-handle.tsx";

const CORNER = "Drag to resize width and height, double-click to reset";

interface Chosen {
  readonly width: (next: number) => void;
  readonly height: (next: number) => void;
  readonly resetWidth?: () => void;
  readonly resetHeight?: () => void;
}

function Panel({ width, height, resetWidth, resetHeight }: Chosen): ReactNode {
  const panel = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ width: 460, height: 600 });
  return (
    <aside ref={panel} aria-label="Panel" style={{ width: size.width }}>
      <ResizeCorner
        width={{
          panel,
          dimension: "width",
          size: size.width,
          min: 320,
          max: 720,
          choose(next) {
            setSize((now) => ({ ...now, width: next }));
            width(next);
          },
          reset: resetWidth ?? (() => undefined),
        }}
        height={{
          panel,
          dimension: "height",
          size: size.height,
          min: 360,
          max: 800,
          choose(next) {
            setSize((now) => ({ ...now, height: next }));
            height(next);
          },
          reset: resetHeight ?? (() => undefined),
        }}
      />
    </aside>
  );
}

function setup(extra: Partial<Chosen> = {}) {
  const width = mock<(next: number) => void>(() => undefined);
  const height = mock<(next: number) => void>(() => undefined);
  render(<Panel width={width} height={height} {...extra} />);
  return {
    width,
    height,
    corner: screen.getByTitle(CORNER),
    panel: screen.getByLabelText("Panel"),
  };
}

describe("ResizeCorner", () => {
  it("resizes the width and the height in one drag towards the top left", () => {
    const { width, height, corner, panel } = setup();

    fireEvent.pointerDown(corner, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(corner, { pointerId: 1, clientX: 440, clientY: 250 });

    // The panel follows the pointer before anything is chosen.
    expect(panel.style.width).toBe("520px");
    expect(panel.style.getPropertyValue("--chat-height")).toBe("650px");
    expect(width).not.toHaveBeenCalled();

    fireEvent.pointerUp(corner, { pointerId: 1, clientX: 440, clientY: 250 });
    expect(width).toHaveBeenCalledWith(520);
    expect(height).toHaveBeenCalledWith(650);
  });

  it("stops each dimension at its own limit", () => {
    const { width, height, corner } = setup();

    fireEvent.pointerDown(corner, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(corner, { pointerId: 1, clientX: 0, clientY: 900 });
    fireEvent.pointerUp(corner, { pointerId: 1, clientX: 0, clientY: 900 });

    expect(width).toHaveBeenCalledWith(720);
    expect(height).toHaveBeenCalledWith(360);
  });

  it("changes nothing on a press that never moved", () => {
    const { width, height, corner } = setup();

    fireEvent.pointerDown(corner, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerUp(corner, { pointerId: 1, clientX: 500, clientY: 300 });

    expect(width).not.toHaveBeenCalled();
    expect(height).not.toHaveBeenCalled();
  });

  it("puts both dimensions back when Escape cancels the drag", () => {
    const { width, height, corner, panel } = setup();

    fireEvent.pointerDown(corner, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(corner, { pointerId: 1, clientX: 440, clientY: 250 });
    fireEvent.keyDown(corner, { key: "Escape" });

    expect(panel.style.width).toBe("460px");
    expect(panel.style.getPropertyValue("--chat-height")).toBe("600px");
    fireEvent.pointerUp(corner, { pointerId: 1, clientX: 440, clientY: 250 });
    expect(width).not.toHaveBeenCalled();
    expect(height).not.toHaveBeenCalled();
  });

  it("resets both dimensions on a double-click", () => {
    const resetWidth = mock(() => undefined);
    const resetHeight = mock(() => undefined);
    const { corner } = setup({ resetWidth, resetHeight });

    fireEvent.doubleClick(corner);

    expect(resetWidth).toHaveBeenCalledTimes(1);
    expect(resetHeight).toHaveBeenCalledTimes(1);
  });
});
