import { expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { contextFor } from "../context.ts";
import { memoryStores } from "../stores.ts";
import { downloadDataset, runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { cubeReply } from "../test/fake-cube.ts";
import { memoryStore } from "../test/tokens.ts";
import { memoryAudit } from "./audit.ts";
import { localAudit } from "./audit-local.ts";

const cube = salesCube();
const dataset = { app: "sales", dataset: "totals" };
const token = { name: "private label", days: 7 };

it("unavailable audit leaves reads and private drafts alone, but prevents changes and exports before work", async () => {
  const repo = await clientRepo(false);
  const tokens = memoryStore();
  const audit = {
    ...memoryAudit(),
    authorize: async () => Promise.reject(new Error("private cause")),
  };
  const context = { ...cube.as("omar@acme.com", repo), drafts: memoryAppDrafts(), audit, tokens };
  expect(await runCommand("whoami", {}, context)).toMatchObject({ ok: true });
  expect(await runCommand("app.create", { app: "new", title: "A draft" }, context)).toMatchObject({
    ok: true,
  });
  const refused = { ok: false, error: { code: "upstream" } };
  expect(await runCommand("app.publish", { app: "new" }, context)).toMatchObject(refused);
  expect(await runCommand("token.create", token, context)).toMatchObject(refused);
  expect(tokens.days).toEqual([]);
  expect(
    await runCommand("mcp.call", { server: "sales", tool: "send", confirm: true }, context),
  ).toMatchObject(refused);
  expect(await runCommand("export.dataset", dataset, context)).toMatchObject(refused);
  expect(await runCommand("export.app", { app: "sales", format: "pdf" }, context)).toMatchObject(
    refused,
  );
  expect(
    await runCommand(
      "answer.export",
      {
        format: "csv",
        line: "Orders by status",
        dataset: { measures: ["orders.count"] },
        component: { type: "table" },
      },
      context,
    ),
  ).toMatchObject(refused);
  expect(
    await runCommand(
      "conversation.answer.export",
      { conversation: "1", call: "chart", format: "png" },
      context,
    ),
  ).toMatchObject(refused);
  expect(
    await runCommand("run.answer", { run: "r_unknown", seen: "reviewed", yes: true }, context),
  ).toMatchObject(refused);
  expect(
    await runCommand("access.person.invite", { email: "sam@acme.com" }, context),
  ).toMatchObject(refused);
  expect(await downloadDataset(dataset, context)).toMatchObject(refused);
  expect(cube.queries).toEqual([]);
});

it("protects shared drafts and live checks without blocking a private draft in the same workspace", async () => {
  const repo = await clientRepo(false);
  const drafts = memoryAppDrafts();
  const context = { ...cube.as("li@acme.com", repo), drafts, audit: undefined };
  const run = async (name: string, input: unknown) => runCommand(name, input, context);
  expect(await run("app.create", { app: "mine", title: "Only mine" })).toMatchObject({ ok: true });
  expect(await run("app.discard", { app: "mine" })).toMatchObject({ ok: true });
  const ops = [{ op: "component.update", id: "orders", set: { title: "New title" } }];
  const message: unknown = expect.stringContaining("audit");
  const refused = { ok: false, error: { code: "not_set_up", message } };
  expect(await run("app.edit", { app: "sales", ops })).toMatchObject(refused);
  expect((await drafts.get("sales")).draft).toBeUndefined();
  const audit = memoryAudit();
  expect(await runCommand("app.edit", { app: "sales", ops }, { ...context, audit })).toMatchObject({
    ok: true,
  });
  expect(await audit.list({})).toMatchObject([{ command: "app.edit", outcome: "succeeded" }]);
  expect(await run("app.discard", { app: "sales" })).toMatchObject(refused);
  expect((await drafts.get("sales")).draft).toBeDefined();
  const developer = { ...cube.as("omar@acme.com", repo), audit: undefined };
  expect(
    await runCommand("draft.check", { kind: "dbt", name: "orders", version: 1 }, developer),
  ).toMatchObject(refused);
  expect(
    await runCommand("draft.discard", { kind: "dbt", name: "orders" }, developer),
  ).toMatchObject(refused);
});

it("only the owner can discard an unpublished app without audit", async () => {
  const repo = await clientRepo(false);
  const drafts = memoryAppDrafts();
  const owner = { ...cube.as("li@acme.com", repo), drafts, audit: undefined };
  const admin = { ...cube.as("maya@acme.com", repo), drafts, audit: undefined };
  for (const create of ["app.create", "app.custom.create"]) {
    const app = "unpublished";
    expect(await runCommand(create, { app, title: "Mine" }, owner)).toMatchObject({ ok: true });
    expect(await runCommand("app.discard", { app }, admin)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
    expect(await runCommand("app.discard", { app }, owner)).toMatchObject({ ok: true });
  }
});

it("commits one authorization before access changes, across independent local connections, and exposes no content or private reads", async () => {
  const root = await mkdtemp(join(tmpdir(), "audit-"));
  try {
    const audit = localAudit(root);
    const tokens = memoryStore();
    const context = {
      ...cube.as("sam@acme.com", await clientRepo(false)),
      operationId: "operation one",
      audit,
      tokens: {
        ...tokens,
        create: async (...args: Parameters<typeof tokens.create>) => {
          expect(await localAudit(root).list({})).toMatchObject([{ outcome: "authorized" }]);
          return tokens.create(...args);
        },
      },
    };
    await runCommand("whoami", {}, context);
    const answers = await Promise.all(
      [audit, localAudit(root)].map(async (store) =>
        runCommand("token.create", token, { ...context, audit: store }),
      ),
    );
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(tokens.days).toEqual([7]);
    expect(await runCommand("usage.audit", {}, context)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    for (const email of ["nia@acme.com", "omar@acme.com"]) {
      const result = await runCommand(
        "usage.audit",
        {},
        { ...cube.as(email, context.repoDir), audit: localAudit(root) },
      );
      expect(result).toMatchObject({
        ok: true,
        result: {
          actions: [{ command: "token.create", person: "sam@acme.com", outcome: "succeeded" }],
        },
      });
      for (const word of [
        "private label",
        "dipper_secret",
        "operation one",
        "whoami",
        "usage.audit",
      ]) {
        expect(JSON.stringify(result)).not.toContain(word);
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("holds streamed exports open until exhaustion or cancellation, not just the first page", async () => {
  const repo = await clientRepo(false);
  for (const complete of [false, true]) {
    const audit = memoryAudit();
    const context = { ...cube.as("sam@acme.com", repo), audit, operationId: "export" };
    cube.replies.push(
      cubeReply([{ "orders.count": 123, "orders.cogs": 456 }], {
        measures: { "orders.count": "Count", "orders.cogs": "Cost" },
      }),
    );
    const opened = await downloadDataset(dataset, context);
    if (!opened.ok) {
      throw new Error(opened.error.message);
    }
    expect(await audit.list({})).toMatchObject([
      { command: "export.dataset", outcome: "authorized" },
    ]);
    expect(await downloadDataset(dataset, context)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    for await (const piece of opened.download.pieces) {
      expect(piece.length).toBeGreaterThan(0);
      if (!complete) {
        break;
      }
    }
    expect(await audit.list({})).toMatchObject([{ outcome: complete ? "succeeded" : "aborted" }]);
  }
});

it("a configured database outage never switches to SQLite or process memory", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "audit-"));
  try {
    const config = {
      repoDir: "fixtures/client",
      cube: cube.cube,
      dataDir,
      auth: { databaseUrl: "unused", secret: "unused" },
    };
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    expect(context.audit).toBeUndefined();
    expect(memoryStores(() => undefined).audit).toBeUndefined();
    expect(
      await runCommand("token.create", token, { ...context, tokens: memoryStore() }),
    ).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(await runCommand("whoami", {}, context)).toMatchObject({ ok: true });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

it("validates before authorization and keeps no failed input or error message", async () => {
  const audit = memoryAudit();
  const context = { ...cube.as("sam@acme.com", "/unused"), audit, tokens: memoryStore() };
  expect(await runCommand("token.create", {}, context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(
    await runCommand("access.person.invite", { email: "sam@acme.com" }, context),
  ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await audit.list({})).toEqual([]);
  expect(await runCommand("token.revoke", { id: "private target" }, context)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  const rows = await audit.list({});
  expect(rows).toMatchObject([{ outcome: "failed", command: "token.revoke" }]);
  expect(JSON.stringify(rows)).not.toContain("private target");
});

it("an interrupted outcome stays authorized and never frees the operation for replay", async () => {
  const audit = {
    ...memoryAudit(),
    finish: async () => Promise.reject(new Error("lost connection")),
  };
  const tokens = memoryStore();
  const context = { ...cube.as("sam@acme.com", "/unused"), audit, tokens, operationId: "once" };
  expect(await runCommand("token.create", token, context)).toMatchObject({
    ok: false,
    error: { code: "unsure" },
  });
  expect(await runCommand("token.create", token, context)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(tokens.days).toEqual([7]);
  expect(await audit.list({})).toMatchObject([{ outcome: "authorized" }]);
});

it("explains how to enable server-side exports in standalone mode", async () => {
  const repoDir = await clientRepo(false);
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  for (const options of [{}, { dataDir: join(repoDir, "private") }]) {
    const context = await contextFor({ repoDir, cube: cube.cube, ...options }, "sam@acme.com", {
      name: "web",
      via: "picker",
    });
    const results = [
      await runCommand("export.app", { app: "sales", format: "pdf" }, context),
      await downloadDataset(dataset, context),
    ];
    for (const result of results) {
      expect(result).toMatchObject({ ok: false, error: { code: "not_set_up" } });
      expect(result.ok ? "" : result.error.message).toContain("DIPPER_DATA_DIR");
    }
  }
});
