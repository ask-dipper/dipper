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

it("says when a custom app's preview saves draft records", () => {
  const custom = { capabilities: { tables: ["cards"] } };
  const result = { id: "ideas", version: 1, published: false, path: "/apps/ideas" };
  const block = JSON.stringify({
    ok: true,
    result: { ...result, app: { title: "Ideas", custom } },
  });
  expect(shownOf({ tool: "app.custom.create" }, [block])).toMatchObject({
    customPreview: { app: "ideas", keepsRecords: true },
  });
});
