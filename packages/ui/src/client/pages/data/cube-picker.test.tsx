import type { CubeList, CubeOrganization } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { ACME_CUBES, ORDERS } from "../../../../stories/sample-data.ts";
import { CubePicker } from "./cube-picker.tsx";

const props = { cube: ORDERS, drafts: [], viewer: "developer", refresh: () => undefined };

it("keeps folded sections searchable and hides editing from admins", async () => {
  const list: CubeList = {
    ...ACME_CUBES,
    sections: [{ title: "Sales", sort: "manual", cubes: ["orders"] }],
  };
  render(<CubePicker {...props} list={list} api={undefined} />);
  fireEvent.click(screen.getByTitle("Choose another cube"));
  fireEvent.click(await screen.findByRole("button", { name: "Sales" }));
  expect(screen.queryByRole("link", { name: /Orders/u })).toBeNull();
  expect(screen.queryByText("Organize cubes…")).toBeNull();
  fireEvent.change(screen.getByPlaceholderText("Find a cube or a column"), {
    target: { value: "customer type" },
  });
  expect(screen.getByRole("link", { name: /Orders/u })).toBeTruthy();
  expect(screen.queryByText("Other")).toBeNull();
});

it("saves a manual section from the developer picker using keyboard-accessible controls", async () => {
  const saved: CubeOrganization[] = [];
  const api = {
    organizeCubes: async (input: CubeOrganization) => {
      saved.push(input);
      return Promise.resolve(input);
    },
  };
  const { rerender } = render(<CubePicker {...props} list={ACME_CUBES} api={api} />);
  fireEvent.click(screen.getByTitle("Choose another cube"));
  fireEvent.click(await screen.findByText("Organize cubes…"));
  fireEvent.click(await screen.findByText("Add section"));
  fireEvent.change(screen.getByLabelText("Section 1 name"), { target: { value: "Commerce" } });
  const choose = async (label: string, name: string) => {
    fireEvent.keyDown(screen.getByLabelText(label), { key: "Enter" });
    fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" });
  };
  await choose("Sort Commerce", "Manual");
  await choose("Section for Orders", "Commerce");
  await choose("Section for Visits", "Commerce");
  fireEvent.click(screen.getByLabelText("Move Visits up"));
  // A concurrent change must not silently give an old draft a fresh version.
  rerender(<CubePicker {...props} list={{ ...ACME_CUBES, sectionVersion: "newer" }} api={api} />);
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => {
    expect(saved).toEqual([
      {
        version: "initial",
        sections: [{ title: "Commerce", sort: "manual", cubes: ["visits", "orders"] }],
      },
    ]);
  });
});
