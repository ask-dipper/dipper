import { describe, expect, it } from "bun:test";
import { shownOf } from "./shown.ts";

describe("shownOf for custom app drafts", () => {
  it("extracts customPreview from app.custom.create and app.custom.edit results", () => {
    const payload = JSON.stringify({
      ok: true,
      result: {
        id: "bfcm-lab",
        version: 2,
        published: false,
        path: "/apps/bfcm-lab",
        app: { title: "BFCM Margin Lab" },
      },
    });
    expect(shownOf({ tool: "app.custom.create" }, [payload])).toEqual({
      customPreview: {
        app: "bfcm-lab",
        title: "BFCM Margin Lab",
        version: 2,
        published: false,
        path: "/apps/bfcm-lab",
      },
    });
    expect(shownOf({ tool: "app.custom.edit" }, [payload])).toEqual({
      customPreview: {
        app: "bfcm-lab",
        title: "BFCM Margin Lab",
        version: 2,
        published: false,
        path: "/apps/bfcm-lab",
      },
    });
    expect(shownOf({ tool: "app.edit" }, [payload])).toEqual({});
  });
});
