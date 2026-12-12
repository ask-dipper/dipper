// Exercise command cancellation through real fetch connections, after the operation starts.
import { writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { contextFor } from "../context.ts";
import type { CubeConnection } from "../cube/client.ts";
import { runCommand } from "../registry.ts";
import { fixtureRepo } from "./client-repo.ts";

const meta = {
  cubes: [
    {
      name: "orders",
      measures: [{ name: "orders.count" }],
      dimensions: [{ name: "orders.channel" }],
    },
  ],
};
const loaded = { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] };
const paths: string[] = [];
let held: ServerResponse | undefined;
let target = "/load";
let skip = 0;
let releasing = false;
const server = createServer((request, response) => {
  request.resume();
  const path = request.url ?? "";
  paths.push(path);
  if (!releasing && path === target && paths.filter((entry) => entry === path).length > skip) {
    held = response;
    return;
  }
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify(path === "/meta" ? meta : releasing ? loaded : { error: "Continue wait" }),
  );
});
let cube: CubeConnection;
let repoDir: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The fake Cube has no port");
  }
  cube = { apiUrl: `http://127.0.0.1:${String(address.port)}`, secret: "test-secret" };
  repoDir = await fixtureRepo();
  await writeFile(
    join(repoDir, "apps", "weekly-sales", "app.yaml"),
    `id: weekly-sales
title: Sales
access: { visibility: workspace }
inputs:
  channel: { type: select, options: { dimension: orders.channel } }
  region: { type: select, options: [north, south] }
layout:
  - { id: notes, type: markdown, at: { x: 0, y: 0, w: 12, h: 4 }, text: Read me. }
`,
  );
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  paths.length = 0;
  held = undefined;
  releasing = false;
});

const cases = [
  // query.run reads the member list once: its freshness reuses the one its check read.
  { name: "query.run", input: { measures: ["orders.count"] }, target: "/meta", skip: 0 },
  { name: "query.run", input: { measures: ["orders.count"] }, target: "/load", skip: 0 },
  { name: "query.run", input: { measures: ["orders.count"] }, target: "/load", skip: 1 },
  {
    name: "input.options",
    input: { app: "weekly-sales", input: "channel" },
    target: "/meta",
    skip: 0,
  },
  { name: "discover", input: { text: "orders" }, target: "/meta", skip: 0 },
];

it.each(cases)("cancels $name during $target after $skip earlier requests", async (scenario) => {
  target = scenario.target;
  skip = scenario.skip;
  const caller = new AbortController();
  const context = {
    ...(await contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" })),
    signal: caller.signal,
  };
  const running = runCommand(scenario.name, scenario.input, context);
  try {
    await eventually(() => {
      expect(held).toBeDefined();
    });
    expect(caller.signal.aborted).toBe(false);
    const sent = paths.length;
    caller.abort();
    // The server sees the active HTTP connection close without sending a reply.
    await eventually(() => {
      expect(held?.destroyed).toBe(true);
    });
    expect(await running).toEqual({
      ok: false,
      error: {
        code: "upstream",
        message: "The caller stopped waiting, so Dipper stopped asking Cube.",
      },
    });
    expect(paths).toHaveLength(sent);
    expect(paths.filter((path) => path === target)).toHaveLength(skip + 1);
  } finally {
    // Finish even an uncancelled request so a failing regression leaves no pending work.
    releasing = true;
    held?.end(JSON.stringify(target === "/meta" ? meta : loaded));
    server.closeAllConnections();
    await running;
  }
});

it("keeps static input options local even with a cancelled caller", async () => {
  const context = {
    ...(await contextFor({ repoDir, cube }, "sam@acme.com", { name: "cli" })),
    signal: AbortSignal.abort(),
  };
  expect(
    await runCommand("input.options", { app: "weekly-sales", input: "region" }, context),
  ).toEqual({ ok: true, result: { options: ["north", "south"] } });
  expect(paths).toEqual([]);
});
