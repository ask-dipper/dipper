import { expect, test } from "bun:test";
import { hrefOf, orderOf, sorted, viewOf, type LibraryView } from "./view.ts";

const ALL: LibraryView = { place: { kind: "all" }, filter: "all", query: "" };

test("reads the rail, the quick filter, and the search from the address", () => {
  expect(viewOf("", true)).toEqual(ALL);
  expect(viewOf("?filter=pinned&q=pulse", false)).toEqual({
    ...ALL,
    filter: "pinned",
    query: "pulse",
  });
  expect(viewOf("?show=archived", true)).toEqual({ ...ALL, place: { kind: "archived" } });
});

test("shows a viewer every app for what only editors get, and ignores what it doesn't know", () => {
  expect(viewOf("?show=archived&filter=mine", false)).toEqual(ALL);
  expect(viewOf("?filter=mine", true)).toEqual({ ...ALL, filter: "mine" });
  expect(viewOf("?filter=drafts", true)).toEqual({ ...ALL, filter: "drafts" });
  expect(viewOf("?filter=drafts", false)).toEqual(ALL);
  expect(viewOf("?show=nowhere&filter=everything", true)).toEqual(ALL);
});

test("reads an old link to the apps in no hub as every app", () => {
  expect(viewOf("?show=none", true)).toEqual(ALL);
  expect(viewOf("?show=none&filter=pinned", true)).toEqual({ ...ALL, filter: "pinned" });
});

test("writes only what differs from every app, so the plain page keeps its plain address", () => {
  expect(hrefOf(ALL)).toBe("/apps");
  expect(hrefOf({ ...ALL, filter: "recent", query: "daily pulse" })).toBe(
    "/apps?filter=recent&q=daily+pulse",
  );
  expect(hrefOf({ ...ALL, place: { kind: "archived" } })).toBe("/apps?show=archived");
});

test("comes back the same from its own address", () => {
  const views: LibraryView[] = [
    { place: { kind: "all" }, filter: "mine", query: "returns & refunds" },
    { place: { kind: "all" }, filter: "pinned", query: "", sort: "created-asc" },
    { place: { kind: "all" }, filter: "recent", query: "", sort: "title-asc" },
  ];
  for (const view of views) {
    expect(viewOf(new URL(hrefOf(view), "http://dipper.test").search, true)).toEqual(view);
  }
});

test("reads the sort from the address, and ignores one it doesn't know", () => {
  expect(viewOf("?sort=updated-desc", false)).toEqual({ ...ALL, sort: "updated-desc" });
  expect(viewOf("?sort=sideways", false)).toEqual(ALL);
  expect(hrefOf({ ...ALL, sort: "title-desc" })).toBe("/apps?sort=title-desc");
});

test("sorts A to Z unless told, except Recently opened, which sorts by last opened", () => {
  expect(orderOf(ALL)).toBe("title-asc");
  expect(orderOf({ filter: "recent" })).toBe("opened");
  expect(orderOf({ filter: "recent", sort: "created-desc" })).toBe("created-desc");
});

test("leaves a filter's own order out of the view, so the address stays plain", () => {
  expect(sorted({ ...ALL, sort: "created-asc" }, "title-asc")).toEqual(ALL);
  expect(viewOf("?sort=title-asc", false)).toEqual(ALL);
  const recent: LibraryView = { ...ALL, filter: "recent" };
  expect(sorted(recent, "title-asc")).toEqual({ ...recent, sort: "title-asc" });
  expect(sorted({ ...recent, sort: "title-asc" }, "opened")).toEqual(recent);
});
