import type { Component } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { ReadyProvider } from "../data/ready.tsx";
import { EditProvider } from "../data/app-edit.ts";
import { startsDrag } from "../layout/edit/handle.ts";
import { ComponentView } from "./kinds/component.tsx";

const SALES: Component = {
  id: "sales",
  type: "section",
  title: "Sales",
  at: { x: 0, y: 0, w: 12, h: 3 },
};

const done = async (): Promise<void> => Promise.resolve();

const renameTo = (title: string) => ({ op: "component.update", id: "sales", set: { title } });

/** The section as an editor has it while the layout is edited, and the op it sends. */
function edited() {
  const rename = vi.fn(done);
  const { container } = render(
    <EditProvider value={rename}>
      <ComponentView component={SALES} />
    </EditProvider>,
  );
  const box = screen.getByRole("textbox", { name: "Section title" });
  const type = (value: string): void => {
    fireEvent.change(box, { target: { value } });
  };
  return { rename, box, type, container };
}

describe("a section", () => {
  it("shows the title as a draggable heading and reports when it has drawn", async () => {
    const report = vi.fn();
    const { container } = render(
      <ReadyProvider value={report}>
        <ComponentView component={SALES} />
      </ReadyProvider>,
    );
    const heading = screen.getByRole("heading", { level: 2, name: "Sales" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(startsDrag(heading, container)).toBe(true);
    await waitFor(() => {
      expect(report).toHaveBeenCalledWith("sales", true);
    });
  });

  it("saves a new title on Enter, without the space around it", () => {
    const { rename, box, type, container } = edited();
    expect(startsDrag(box, container)).toBe(false);
    box.focus();
    type("  Sales by channel ");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(rename).toHaveBeenCalledExactlyOnceWith(renameTo("Sales by channel"));
  });

  it("saves a new title when the text box is left", () => {
    const { rename, box, type } = edited();
    type("Orders");
    fireEvent.blur(box);
    expect(rename).toHaveBeenCalledExactlyOnceWith(renameTo("Orders"));
  });

  it("puts the old title back on Escape, and when the box is left empty", () => {
    const { rename, box, type } = edited();
    type("Orders");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box).toHaveProperty("value", "Sales");
    type("   ");
    fireEvent.blur(box);
    expect(box).toHaveProperty("value", "Sales");
    expect(rename).not.toHaveBeenCalled();
  });

  it("sends nothing for a title that didn't change", () => {
    const { rename, box } = edited();
    fireEvent.blur(box);
    expect(rename).not.toHaveBeenCalled();
  });
});
