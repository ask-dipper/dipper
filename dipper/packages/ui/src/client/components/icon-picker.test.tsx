import { fireEvent, render, screen } from "@testing-library/react";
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
