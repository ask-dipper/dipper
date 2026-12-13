// @vitest-environment happy-dom
import type { Listing } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DiscoverPage } from "./discover.tsx";
import { catalogueApi } from "./catalogue-api.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/discover");
});

test("Discover opens a readable detail and refreshes both tabs after saving", async () => {
  let item: Listing = {
    id: "skill:my-data",
    title: "My data",
    category: "Skills",
    description: "Explore this workspace",
    author: "Dipper",
    audience: "Everyone",
    action: "Run skill",
    requirements: [],
    status: "Ready",
    ready: true,
    library: [],
    saved: false,
  };
  vi.spyOn(catalogueApi, "list").mockImplementation(async () => Promise.resolve([item]));
  vi.spyOn(catalogueApi, "get").mockImplementation(async () =>
    Promise.resolve({ ...item, method: "Read the metrics." }),
  );
  const save = vi.spyOn(catalogueApi, "save").mockImplementation(async () => {
    item = { ...item, saved: true, library: ["All in library", "Saved for later"] };
    return Promise.resolve(item);
  });
  render(<DiscoverPage />);
  fireEvent.click(await screen.findByText("My data"));
  expect(await screen.findByText("Read the metrics.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
  expect(await screen.findByRole("button", { name: "Saved" })).toBeDefined();
  expect(save).toHaveBeenCalledWith(item.id, true);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: "Library" }));
  fireEvent.click(await screen.findByRole("button", { name: /Saved for later/ }));
  expect(screen.getByText("My data")).toBeDefined();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing here" } });
  expect(screen.getByText(/No matches/)).toBeDefined();
});
