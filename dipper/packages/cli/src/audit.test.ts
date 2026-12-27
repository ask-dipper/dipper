import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeCube } from "@dipper/core";
import { laptop, printed } from "../test/fake-host.ts";

const repo = fileURLToPath(new URL("../../../fixtures/client", import.meta.url));

test("local exports audit the final write, including failures before any bytes reach disk", async () => {
  const data = await mkdtemp(join(tmpdir(), "dipper-export-"));
  const cube = await startFakeCube();
  try {
    cube.members.set("everyone", [
      { name: "sales.net_revenue", kind: "measure" },
      { name: "sales.refunds", kind: "measure" },
      { name: "sales.sales_channel", kind: "dimension" },
      { name: "sales.happened_at", kind: "dimension", type: "time" },
    ]);
    const { run } = await laptop({
      DIPPER_DATA_DIR: data,
      DIPPER_REPO: repo,
      DIPPER_CUBE_URL: cube.cube.apiUrl,
      DIPPER_CUBE_SECRET: cube.cube.secret,
    });
    const call = [
      "--local",
      "--as",
      "sam@acme.com",
      "export.dataset",
      JSON.stringify({ app: "weekly-sales", dataset: "by_channel" }),
    ];
    const audit = async () =>
      printed(await run(["--local", "--as", "dev@acme.com", "usage.audit"]));
    const queue = () => {
      cube.replies.push({
        data: [
          { "sales.sales_channel": "private row", "sales.net_revenue": "45", "sales.refunds": "3" },
        ],
        annotation: {
          measures: {
            "sales.net_revenue": { title: "Net", type: "number" },
            "sales.refunds": { title: "Refunds", type: "number" },
          },
          dimensions: { "sales.sales_channel": { type: "string", title: "Channel" } },
          timeDimensions: {},
        },
      });
    };
    queue();
    const streamed = await run([...call, "--out", "-"]);
    expect(streamed.raw).toContain("private row");
    expect(await audit()).toMatchObject({
      ok: true,
      result: { actions: [{ person: "sam@acme.com", outcome: "succeeded" }] },
    });
    queue();
    const failed = await run([...call, "--out", join(data, "missing", "file.csv")]);
    expect(failed.code).toBe(1);
    const page = await audit();
    expect(page).toMatchObject({
      ok: true,
      result: { actions: [{ outcome: "aborted" }, { outcome: "succeeded" }] },
    });
    expect(JSON.stringify(page)).not.toContain("private row");
    queue();
    expect((await run(call)).out).toContain("private row");
    expect(await audit()).toMatchObject({
      result: {
        actions: [{ outcome: "succeeded" }, { outcome: "aborted" }, { outcome: "succeeded" }],
      },
    });
  } finally {
    cube.close();
    await rm(data, { recursive: true, force: true });
  }
});
