import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { readKept } from "../../browser/stored.ts";
import { AppearanceSection } from "./appearance.tsx";

it("applies and remembers mode and accent choices directly in Settings", () => {
  render(<AppearanceSection />);
  const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
  const root = document.documentElement;
  choose("Dark");
  choose("Ocean");
  expect(root.classList.contains("dark")).toBe(true);
  expect(root.getAttribute("data-accent")).toBe("ocean");
  expect(readKept("dipper.mode")).toBe("dark");
  expect(readKept("dipper.accent")).toBe("ocean");
  choose("Light");
  expect(root.classList.contains("dark")).toBe(false);
  choose("Coral");
  choose("System");
  expect(root.hasAttribute("data-accent")).toBe(false);
  expect(readKept("dipper.mode")).toBe("system");
});
