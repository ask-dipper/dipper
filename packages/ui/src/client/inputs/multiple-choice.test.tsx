// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MultipleChoice } from "./multiple-choice.tsx";

const OPTIONS = ["Online", "In store"];

function draw(value: string[]) {
  const apply = vi.fn();
  render(
    <MultipleChoice
      label="Channel"
      value={value}
      options={OPTIONS}
      loading={false}
      onChange={apply}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Channel,/ }));
  return apply;
}

it("keeps the current selection and adds a second choice on Apply", () => {
  const apply = draw(["Online"]);
  const online = screen.getByRole("checkbox", { name: "Online" });
  expect(online.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("checkbox", { name: "In store" }));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(apply).toHaveBeenCalledWith(["Online", "In store"]);
});

it("clears all selected choices on Apply", () => {
  const apply = draw(["Online", "In store"]);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(apply).toHaveBeenCalledWith(null);
});
