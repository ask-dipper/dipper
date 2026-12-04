import { fireEvent, screen } from "@testing-library/react";

/** Opens a styled choice with the keyboard and picks an option by its visible label. */
export function pickChoice(control: HTMLElement, name: string): void {
  fireEvent.keyDown(control, { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name }));
}
