import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "bun:test";
import { Icons } from "./icon-picker.tsx";

function Picker() {
  const [icon, setIcon] = useState<string>("tag");
  return <Icons icon={icon} onPick={setIcon} />;
}

it("filters by icon name and keeps the pick when the search changes", () => {
  render(<Picker />);
  const search = screen.getByRole("searchbox", { name: "Search icons" });
  const type = (value: string) => fireEvent.change(search, { target: { value } });
  type("  Chart Scatter ");
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  fireEvent.click(screen.getByRole("radio", { name: "Chart scatter" }));
  expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);
  type("nothing matches");
  expect(screen.getByRole("status").textContent).toContain("No icons found");
  type("");
  expect(screen.getByRole("radio", { checked: true })).toBe(
    screen.getByRole("radio", { name: "Chart scatter" }),
  );
  expect(screen.getByRole("radio", { name: "Tag" })).toBeTruthy();
});

it("gives the selected icon the only radio Tab stop and picks the next icon with an arrow", async () => {
  render(<Picker />);
  const tag = screen.getByRole("radio", { name: "Tag" });
  act(() => {
    tag.focus();
  });
  const radios = screen.getAllByRole("radio");
  expect(radios.filter((radio) => radio.tabIndex === 0)).toEqual([tag]);
  fireEvent.keyDown(tag, { key: "ArrowDown" });
  const next = radios.at((radios.indexOf(tag) + 1) % radios.length);
  if (next === undefined) {
    throw new Error("Missing the next radio.");
  }
  await waitFor(() => {
    expect(document.activeElement).toBe(next);
    expect(screen.getByRole("radio", { checked: true })).toBe(next);
  });
});
