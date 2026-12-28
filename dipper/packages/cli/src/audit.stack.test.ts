import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readTestStack, startFakeCube } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { laptop, printed } from "../test/fake-host.ts";

const repo = fileURLToPath(new URL("../../../fixtures/client", import.meta.url));

const Page = Type.Object({
  result: Type.Object({
    actions: Type.Array(
      Type.Object({ command: Type.String(), at: Type.String(), outcome: Type.Unknown() }),
    ),
  }),
});

test("local exports audit the final write, including failures before any bytes reach disk", async () => {
  const data = await mkdtemp(join(tmpdir(), "dipper-export-"));
  const cube = await startFakeCube();
  const started = new Date().toISOString();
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
      DIPPER_AUTH_SECRET: "a-made-up-secret-of-32-characters-or-more",
      DIPPER_AUTH_DATABASE_URL: readTestStack().databaseUrl,
      DIPPER_GOOGLE_CLIENT_ID: "id",
      DIPPER_GOOGLE_CLIENT_SECRET: "secret",
    });
    const migrated = await run(["--local", "--as", "dev@acme.com", "stack.migrate"]);
    expect(printed(migrated)).toMatchObject({ ok: true });
    const call = [
      "--local",
      "--as",
      "sam@acme.com",
      "export.dataset",
      JSON.stringify({ app: "weekly-sales", dataset: "by_channel" }),
    ];
    const audit = async () => {
      const page = Value.Parse(
        Page,
        printed(await run(["--local", "--as", "dev@acme.com", "usage.audit"])),
      ).result;
      // The database is every stack test's, so only this run's exports count.
      return page.actions.filter(
        ({ command, at }) => command === "export.dataset" && at >= started,
      );
    };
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
    expect(await audit()).toMatchObject([{ person: "sam@acme.com", outcome: "done" }]);
    queue();
    const failed = await run([...call, "--out", join(data, "missing", "file.csv")]);
    expect(failed.code).toBe(1);
    const page = await audit();
    expect(page).toMatchObject([{ outcome: "stopped" }, { outcome: "done" }]);
    expect(JSON.stringify(page)).not.toContain("private row");
    queue();
    expect((await run(call)).out).toContain("private row");
    expect(await audit()).toMatchObject([
      { outcome: "done" },
      { outcome: "stopped" },
      { outcome: "done" },
    ]);
  } finally {
    cube.close();
    await rm(data, { recursive: true, force: true });
  }
});
