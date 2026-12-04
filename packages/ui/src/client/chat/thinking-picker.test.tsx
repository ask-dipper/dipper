// @vitest-environment happy-dom
// The thinking picker: the ask box shows only the level's name, and the menu is a track of levels
// that says what the level under the pointer costs.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThinkingPicker } from "./thinking-picker.tsx";

afterEach(cleanup);

const LEVELS = ["low", "medium", "max"] as const;

const open = async (): Promise<void> => {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Thinking: Medium" }), { button: 0 });
  await screen.findByRole("menu");
};

describe("ThinkingPicker", () => {
  it("describes the chosen level in the menu, not in the ask box", async () => {
    render(<ThinkingPicker level="medium" levels={LEVELS} disabled={false} select={vi.fn()} />);
    expect(screen.queryByText("Balanced speed and care")).toBeNull();
    await open();
    expect(screen.getByText("Balanced speed and care")).toBeTruthy();
  });

  it("describes the level under the pointer before it is chosen", async () => {
    render(<ThinkingPicker level="medium" levels={LEVELS} disabled={false} select={vi.fn()} />);
    await open();
    fireEvent.focus(screen.getByRole("menuitem", { name: "Max" }));
    expect(screen.getByText("Deepest and slowest")).toBeTruthy();
  });

  it("chooses a level and closes", async () => {
    const select = vi.fn();
    render(<ThinkingPicker level="medium" levels={LEVELS} disabled={false} select={select} />);
    await open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Low" }));
    expect(select).toHaveBeenCalledWith("low");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("moves along the track with the left and right arrow keys", async () => {
    render(<ThinkingPicker level="medium" levels={LEVELS} disabled={false} select={vi.fn()} />);
    await open();
    const medium = screen.getByRole("menuitem", { name: "Medium" });
    medium.focus();
    fireEvent.keyDown(medium, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Max" }));
    fireEvent.keyDown(document.activeElement ?? medium, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(medium);
  });
});
