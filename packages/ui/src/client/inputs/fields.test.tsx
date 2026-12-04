// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Choice, PillChoice } from "./fields.tsx";

const CHANNELS = [
  { value: "", label: "All" },
  { value: "web", label: "Online" },
  { value: "pos", label: "In store" },
];

const pill = () => screen.getByRole("combobox", { name: "Channel" });
const list = () => screen.getByRole("listbox");

function draw(value = "") {
  const apply = vi.fn();
  render(<PillChoice label="Channel" value={value} options={CHANNELS} onChange={apply} />);
  return apply;
}

it("shows the name and value inside one filter control", () => {
  draw("web");
  expect(pill().textContent).toBe("Channel: Online");
  expect(within(pill()).getByText("Channel:").classList.contains("sr-only")).toBe(false);
  expect(pill().querySelector("svg")).not.toBeNull();
});

it("shows all the options with the current choice selected when opened from the keyboard", async () => {
  draw("web");
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.keyDown(pill(), { key: "Enter" });
  expect(
    within(list())
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["All", "Online", "In store"]);
  await waitFor(() => {
    expect(document.activeElement).toBe(
      within(list()).getByRole("option", { name: "Online", selected: true }),
    );
  });
});

it("applies and closes with the arrow keys and Enter, then restores focus", async () => {
  const apply = draw();
  expect(pill().textContent).toBe("Channel: All");
  fireEvent.keyDown(pill(), { key: "ArrowDown" });
  const all = within(list()).getByRole("option", { name: "All" });
  await waitFor(() => {
    expect(document.activeElement).toBe(all);
  });
  fireEvent.keyDown(all, { key: "ArrowDown" });
  const online = within(list()).getByRole("option", { name: "Online" });
  await waitFor(() => {
    expect(document.activeElement).toBe(online);
  });
  fireEvent.keyDown(online, { key: "Enter" });
  expect(apply).toHaveBeenCalledWith("web");
  expect(screen.queryByRole("listbox")).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(pill());
  });
});

it("Escape closes without applying", async () => {
  const apply = draw();
  fireEvent.keyDown(pill(), { key: "Enter" });
  fireEvent.keyDown(list(), { key: "Escape" });
  expect(apply).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(pill());
  });
});

it("names option groups, respects disabled options, and passes through an empty value", () => {
  const apply = vi.fn();
  render(
    <Choice
      label="Rule"
      value="web"
      options={[
        {
          label: "Channels",
          options: [{ value: "pos", label: "In store", disabled: true }, ...CHANNELS.slice(0, 2)],
        },
      ]}
      onChange={apply}
    />,
  );
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Rule" }), { key: "ArrowDown" });
  const group = within(list()).getByRole("group", { name: "Channels" });
  expect(
    within(group).getByRole("option", { name: "In store" }).getAttribute("aria-disabled"),
  ).toBe("true");
  fireEvent.click(within(group).getByRole("option", { name: "All" }));
  expect(apply).toHaveBeenCalledWith("");
});
