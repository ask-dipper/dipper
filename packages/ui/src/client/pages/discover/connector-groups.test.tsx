import type { Listing } from "@dipper/core/browser";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import { Storefront } from "./storefront.tsx";

afterEach(cleanup);
function item(name: string, key: "Set" | "Missing" | "Unknown" | "Partial", active = 0): Listing {
  return {
    id: `connector:${name}`,
    title: name,
    category: "Connectors",
    connector: { active, total: 3, key },
    description: "Sources",
    author: "Dipper",
    audience: "Workspace",
    requirements: [],
    ready: true,
    status: "",
    action: "Review sources",
    saved: false,
    library: [],
  };
}
const items = [
  item("shopify", "Missing"),
  item("ga4", "Set"),
  item("future", "Unknown"),
  item("meta_ads", "Partial", 2),
  item("other", "Partial"),
];
test("Discover previews active connectors first, then configured keys", () => {
  render(<Storefront items={items} browsing showAll={vi.fn()} />);
  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
    "/discover?item=connector%3Ameta_ads",
    "/discover?item=connector%3Aga4",
    "/discover?item=connector%3Ashopify",
  ]);
  expect(screen.getByText("Some keys missing")).toBeDefined();
  expect(screen.getByText("2 / 3")).toBeDefined();
  expect(screen.getByRole("link", { name: /ga4 Key set, nothing loading/ })).toBeDefined();
});
test("the full list separates missing, partial and unavailable keys and keeps the builder", () => {
  const builder: Listing = {
    ...item("builder", "Missing"),
    id: "builder:pipe",
    title: "Build a connector",
  };
  delete builder.connector;
  const { container } = render(
    <Storefront items={[...items, builder]} browsing={false} showAll={vi.fn()} />,
  );
  expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
    "Connectors",
    "Loading sources · 1",
    "Key set, nothing loading · 1",
    "No key · 1",
    "Some keys missing · 1",
    "Key status unavailable · 1",
  ]);
  expect(screen.getByRole("link", { name: /Build a connector/ })).toBeDefined();
  expect(container.querySelectorAll("img")).toHaveLength(3);
});
