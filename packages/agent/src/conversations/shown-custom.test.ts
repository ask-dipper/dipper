import { expect, it } from "bun:test";
import { shownOf } from "./shown.ts";

it("shows a custom app's preview from the results that create or edit its draft", () => {
  const draft = { version: 2, published: false, path: "/apps/bfcm-lab" };
  const title = "BFCM Margin Lab";
  const blocks = [
    JSON.stringify({ ok: true, result: { id: "bfcm-lab", ...draft, app: { title } } }),
  ];
  for (const tool of ["app.custom.create", "app.custom.edit"]) {
    expect(shownOf({ tool }, blocks)).toEqual({
      customPreview: { app: "bfcm-lab", title, ...draft },
    });
  }
  expect(shownOf({ tool: "app.edit" }, blocks)).toEqual({});
});
