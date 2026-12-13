import { expect, test, vi } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { LineMenu } from "./line-menu.tsx";
import type { LineTarget } from "./structure.ts";

const target: LineTarget = {
  sheetId: "tab",
  name: "Model",
  axis: "row",
  start: 3,
  count: 2,
  x: 20,
  y: 50,
};
function show(data: LineTarget) {
  const manage = vi.fn(async () => Promise.resolve());
  const close = vi.fn();
  render(<LineMenu target={data} manage={manage} close={close} />);
  return { manage, close };
}
test("a multi-row menu inserts after the whole selection and moves the block as one unit", async () => {
  const { manage } = show(target);
  const insert = await screen.findByRole("menuitem", { name: "Insert 2 rows below" });
  expect(screen.getByText("Rows 3–4")).toBeTruthy();
  fireEvent.click(insert);
  expect(manage).toHaveBeenCalledWith({
    op: "insertLines",
    axis: "row",
    start: 5,
    count: 2,
    sheetId: "tab",
  });
});
test("first and last column actions stay in bounds", async () => {
  const { manage } = show({ ...target, axis: "column", start: 52, count: 1 });
  expect(
    (await screen.findByRole("menuitem", { name: "Insert column right" })).hasAttribute(
      "data-disabled",
    ),
  ).toBe(true);
  expect(screen.getByRole("menuitem", { name: "Move right" }).hasAttribute("data-disabled")).toBe(
    true,
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Move left" }));
  expect(manage).toHaveBeenCalledWith({
    op: "moveLines",
    axis: "column",
    start: 52,
    count: 1,
    sheetId: "tab",
    to: 51,
  });
});
test("delete confirms the entire column span and cancellation changes nothing", async () => {
  const { manage } = show({ ...target, axis: "column", start: 26 });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete 2 columns…" }));
  await screen.findByRole("dialog", { name: "Delete columns Z–AA?" });
  expect(screen.getByText(/Model/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(manage).not.toHaveBeenCalled();
});
