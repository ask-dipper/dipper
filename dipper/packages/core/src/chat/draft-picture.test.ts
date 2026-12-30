import type { App } from "@dipper/contracts";
import { expect, it } from "bun:test";
import { pictureAfter } from "./draft-picture.ts";

const at = { x: 0, y: 0, w: 6, h: 8 };
const card = (id: string, folder: string) => ({
  id,
  type: "custom" as const,
  source: `components/${folder}/index.tsx`,
  at,
});
const app: App = {
  id: "sales",
  title: "Sales",
  layout: [
    card("ring", "ring"),
    card("list", "list"),
    card("list_two", "list"),
    { id: "notes", type: "markdown", text: "Hi", at },
  ],
};
const edited = {
  id: "sales",
  version: 1,
  published: true,
  app,
  can: {
    edit: true,
    setVisibility: false,
    setOwner: false,
    lock: false,
    archive: false,
    restore: false,
  },
  createdAt: "2026-11-10T14:00:00.000Z",
  createdBy: "maya@acme.com",
  updatedAt: "2026-11-10T14:00:00.000Z",
  changes: [],
  changed: [],
  drift: false,
  problems: [],
  path: "/apps/sales",
};
const after = (op: unknown, result: unknown = edited) =>
  pictureAfter("app.edit", { app: "sales", ops: [op] }, result);
const code = (name: string) => ({ op: "component.code", name, files: { "index.tsx": "x" } });

it("looks at the card whose code or settings changed, or the app when several did", () => {
  expect(after(code("ring"))).toEqual({ app: "sales", component: "ring" });
  expect(after({ op: "component.update", id: "ring", set: { title: "Ring" } })).toEqual({
    app: "sales",
    component: "ring",
  });
  expect(after(code("list"))).toEqual({ app: "sales" });
});

it("still looks at the card when the same edit copies another", () => {
  const ops = [{ op: "component.copy", from: "margins", component: "ring" }, code("ring")];
  expect(pictureAfter("app.edit", { app: "sales", ops }, edited)).toEqual({
    app: "sales",
    component: "ring",
  });
  expect(after(ops[0])).toBeUndefined();
});

it("takes no picture of an edit whose check says enough, or of a draft with problems", () => {
  expect(after({ op: "component.update", id: "notes", set: { text: "Hello" } })).toBeUndefined();
  expect(after({ op: "layout.move", id: "ring", x: 1, y: 0 })).toBeUndefined();
  expect(after(code("ring"), { ...edited, problems: ["ring: no"] })).toBeUndefined();
  expect(pictureAfter("app.publish", {}, edited)).toBeUndefined();
});

it("still looks at a card in a draft that only a publish would refuse", () => {
  const shared = { ...edited, problems: ["The app is shared with sales."], draws: true };
  expect(after(code("ring"), shared)).toEqual({ app: "sales", component: "ring" });
});

it("looks at the whole of a custom app after each write", () => {
  expect(pictureAfter("app.custom.edit", {}, { id: "lab" })).toEqual({ app: "lab" });
});
