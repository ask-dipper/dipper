import { expect, it } from "bun:test";
import { shownOf } from "./shown.ts";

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
