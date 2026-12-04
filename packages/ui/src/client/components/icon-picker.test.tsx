// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { Icons } from "./icon-picker.tsx";

function Picker() {
  const [icon, setIcon] = useState<string>("tag");
  return <Icons icon={icon} onPick={setIcon} />;
}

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
  await waitFor(() => {
    expect(document.activeElement).toBe(next);
    expect(screen.getByRole("radio", { checked: true })).toBe(next);
  });
});
