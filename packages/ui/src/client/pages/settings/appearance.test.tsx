// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { ACCENT_KEY } from "../../theme/accent.ts";
import { MODE_KEY, showHostMode } from "../../theme/mode.ts";
import { AppearanceSection } from "./appearance.tsx";

afterEach(() => {
  window.localStorage.clear();
  showHostMode("light");
  document.documentElement.removeAttribute("data-accent");
});

const choice = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) });

test("switches the mode and keeps the choice", () => {
  render(<AppearanceSection />);
  fireEvent.click(choice("Dark"));
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(window.localStorage.getItem(MODE_KEY)).toBe("dark");
  expect(choice("Dark").getAttribute("aria-checked")).toBe("true");
  expect(choice("System").getAttribute("aria-checked")).toBe("false");

  fireEvent.click(choice("Light"));
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  expect(window.localStorage.getItem(MODE_KEY)).toBe("light");
});

test("switches the accent color and keeps the choice", () => {
  render(<AppearanceSection />);
  expect(choice("Coral").getAttribute("aria-checked")).toBe("true");

  fireEvent.click(choice("Ocean"));
  expect(document.documentElement.getAttribute("data-accent")).toBe("ocean");
  expect(window.localStorage.getItem(ACCENT_KEY)).toBe("ocean");
  expect(choice("Ocean").getAttribute("aria-checked")).toBe("true");
  expect(choice("Coral").getAttribute("aria-checked")).toBe("false");

  fireEvent.click(choice("Coral"));
  expect(document.documentElement.hasAttribute("data-accent")).toBe(false);
  expect(window.localStorage.getItem(ACCENT_KEY)).toBe("coral");
});

test.each([
  { group: "Mode", start: "Light", next: "Dark" },
  { group: "Accent color", start: "Coral", next: "Tangerine" },
])("moves and picks $group with the arrows, with one Tab stop", async ({ group, start, next }) => {
  render(<AppearanceSection />);
  fireEvent.click(choice(start));
  act(() => {
    choice(start).focus();
  });
  const radios = within(screen.getByRole("radiogroup", { name: group })).getAllByRole("radio");
  expect(radios.filter((radio) => radio.tabIndex === 0)).toEqual([choice(start)]);
  fireEvent.keyDown(choice(start), { key: "ArrowRight" });
  await waitFor(() => {
    expect(document.activeElement).toBe(choice(next));
    expect(choice(next).getAttribute("aria-checked")).toBe("true");
  });
  fireEvent.click(choice(start));
});

test("offers the six tested accents", () => {
  render(<AppearanceSection />);
  const names = screen
    .getAllByRole("radio")
    .map((radio) => radio.getAttribute("aria-label"))
    .slice(3);
  expect(names).toEqual(["Coral", "Tangerine", "Forest", "Ocean", "Grape", "Graphite"]);
});
