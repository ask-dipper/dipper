// Driver tree end to end against Acme's live Cube and headless Chromium export.
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor, readTestStack, runCommand, type Config } from "@dipper/core";
import { DatasetResult, SplitDimensionsResult } from "@dipper/core/browser";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { portOf } from "../test/http-harness.ts";
import { startServer } from "./server.ts";

const settings = readTestStack();

const APP_YAML = `id: revenue-tree
title: Revenue drivers
access: { visibility: workspace }
inputs:
  range:
    type: date_range
    label: Dates
    default: { operator: between, start: "2025-02-24", end: "2025-03-16", compare: previous_period }
datasets:
  net_revenue:
    measures: [sales.net_revenue]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    compare: true
  net_sales:
    measures: [sales.net_sales]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    compare: true
  gross_sales:
    measures: [sales.gross_sales]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    compare: true
  gross_web:
    measures: [sales.gross_sales]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    filters: [{ member: sales.sales_channel, operator: equals, values: [web] }]
    compare: true
  gross_pos:
    measures: [sales.gross_sales]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    filters: [{ member: sales.sales_channel, operator: equals, values: [pos] }]
    compare: true
  discounts:
    measures: [sales.discounts]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    compare: true
  refunds:
    measures: [sales.refunds]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    compare: true
  shipping:
    measures: [sales.shipping]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    compare: true
layout:
  fill:
    id: rev_tree
    type: driver_tree
    title: Revenue drivers
    root:
      id: net_rev
      label: Net revenue
      dataset: net_revenue
      field: sales.net_revenue
      relation: sum
      sparkline: true
      children:
        - id: net_sales
          label: Net sales
          dataset: net_sales
          field: sales.net_sales
          relation: signed_sum
          sparkline: true
          children:
            - id: gross_sales
              label: Gross sales
              dataset: gross_sales
              field: sales.gross_sales
              relation: sum
              sign: add
              collapsed: true
              children:
                - id: gross_web
                  label: Web
                  subtitle: Channel = web
                  dataset: gross_web
                  field: sales.gross_sales
                - id: gross_pos
                  label: POS
                  subtitle: Channel = pos
                  dataset: gross_pos
                  field: sales.gross_sales
            - id: discounts
              label: Discounts
              dataset: discounts
              field: sales.discounts
              sign: subtract
              direction: down_is_good
            - id: refunds
              label: Refunds
              dataset: refunds
              field: sales.refunds
              sign: subtract
              direction: down_is_good
        - id: shipping
          label: Shipping
          dataset: shipping
          field: sales.shipping
`;

const File = Type.Object({ filename: Type.String(), type: Type.String(), base64: Type.String() });
const Shot = Type.Object({ mimeType: Type.Literal("image/jpeg"), base64: Type.String() });
const AppCheck = Type.Object({
  components: Type.Array(
    Type.Object({
      id: Type.String(),
      type: Type.String(),
      state: Type.String(),
    }),
  ),
});
const Sparkline = Type.Object({
  current: Type.Object({ rows: Type.Array(Type.Record(Type.String(), Type.Unknown())) }),
  comparison: Type.Object({ rows: Type.Array(Type.Record(Type.String(), Type.Unknown())) }),
});

const inputs = {
  range: {
    operator: "between",
    start: "2025-02-24",
    end: "2025-03-16",
    compare: "previous_period",
  },
};

let tmpRepo = "";
let server: Server | undefined;
let config: Config;

beforeAll(async () => {
  tmpRepo = await mkdtemp(join(tmpdir(), "dipper-driver-tree-"));
  const skip = new Set(
    [".git", "generator", "orchestration", "transform"].map((dir) => join(settings.repoDir, dir)),
  );
  await cp(settings.repoDir, tmpRepo, { recursive: true, filter: (source) => !skip.has(source) });
  await mkdir(join(tmpRepo, "apps", "revenue-tree"), { recursive: true });
  await writeFile(join(tmpRepo, "apps", "revenue-tree", "app.yaml"), APP_YAML);

  const serverConfig = { ...settings, repoDir: tmpRepo, webUrl: "http://127.0.0.1:0" };
  server = await startServer(serverConfig, { dev: false });
  config = { ...serverConfig, webUrl: `http://127.0.0.1:${String(portOf(server))}` };
}, 60_000);

afterAll(async () => {
  if (server !== undefined) {
    const closing = server;
    await new Promise<void>((resolve) => {
      closing.close(() => {
        resolve();
      });
    });
  }
  if (tmpRepo !== "") {
    await rm(tmpRepo, { recursive: true, force: true });
  }
});

describe("driver_tree against live Cube and Chromium", () => {
  it("passes app.check across visible nodes and sparklines", async () => {
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const envelope = await runCommand("app.check", { app: "revenue-tree", inputs }, context);
    if (!envelope.ok || !Value.Check(AppCheck, envelope.result)) {
      throw new Error(`app.check failed: ${JSON.stringify(envelope)}`);
    }
    expect(envelope.result.components).toEqual<unknown>([
      expect.objectContaining({ id: "rev_tree", type: "driver_tree", state: "drawn" }),
    ]);
  });

  it("runs sparkline time series and comparison periods on Cube", async () => {
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const envelope = await runCommand(
      "dataset.run",
      { app: "revenue-tree", dataset: "net_revenue", inputs, sparkline: true },
      context,
    );
    if (!envelope.ok || !Value.Check(Sparkline, envelope.result)) {
      throw new Error(`dataset.run failed: ${JSON.stringify(envelope)}`);
    }
    expect(envelope.result.current.rows.length).toBeGreaterThan(1);
    expect(envelope.result.comparison.rows.length).toBeGreaterThan(0);
  });

  it("discovers split dimensions and runs single and nested ad-hoc splits on Cube", async () => {
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const dimsEnvelope = await runCommand(
      "dataset.dimensions",
      { app: "revenue-tree", dataset: "net_revenue" },
      context,
    );
    if (!dimsEnvelope.ok || !Value.Check(SplitDimensionsResult, dimsEnvelope.result)) {
      throw new Error(`dataset.dimensions failed: ${JSON.stringify(dimsEnvelope)}`);
    }
    const names = dimsEnvelope.result.dimensions.map((d) => d.name);
    expect(names).toEqual<unknown>(
      expect.arrayContaining(["sales.sales_channel", "sales.product", "products.product_type"]),
    );
    expect(names).not.toContain("sales.happened_at");
    expect(names).not.toContain("sales.sale_id");

    const channelEnvelope = await runCommand(
      "dataset.run",
      { app: "revenue-tree", dataset: "net_revenue", inputs, splitBy: "sales.sales_channel" },
      context,
    );
    if (!channelEnvelope.ok || !Value.Check(DatasetResult, channelEnvelope.result)) {
      throw new Error(`dataset.run splitBy failed: ${JSON.stringify(channelEnvelope)}`);
    }
    expect(channelEnvelope.result.current.rows.length).toBeGreaterThan(0);
    expect(channelEnvelope.result.comparison?.rows.length).toBeGreaterThan(0);

    const nestedEnvelope = await runCommand(
      "dataset.run",
      {
        app: "revenue-tree",
        dataset: "net_revenue",
        inputs,
        slice: [{ member: "sales.sales_channel", value: "web" }],
        splitBy: "products.product_type",
      },
      context,
    );
    if (!nestedEnvelope.ok || !Value.Check(DatasetResult, nestedEnvelope.result)) {
      throw new Error(`dataset.run nested split failed: ${JSON.stringify(nestedEnvelope)}`);
    }
    expect(nestedEnvelope.result.current.rows.length).toBeGreaterThan(0);
  });

  it("renders the driver_tree app as a PNG and chat JPEG", async () => {
    const cli = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const pngEnvelope = await runCommand(
      "export.app",
      { app: "revenue-tree", inputs, format: "png" },
      cli,
    );
    if (!pngEnvelope.ok || !Value.Check(File, pngEnvelope.result)) {
      throw new Error(`export.app failed: ${JSON.stringify(pngEnvelope)}`);
    }
    const pngBytes = Buffer.from(pngEnvelope.result.base64, "base64");
    expect(pngEnvelope.result).toMatchObject({ filename: "revenue-tree.png", type: "image/png" });
    expect(pngBytes.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(pngBytes.length).toBeGreaterThan(5_000);

    const chat = await contextFor(config, "sam@acme.com", { name: "chat" });
    const shotEnvelope = await runCommand("view.screenshot", { app: "revenue-tree", inputs }, chat);
    if (!shotEnvelope.ok || !Value.Check(Shot, shotEnvelope.result)) {
      throw new Error(`view.screenshot failed: ${JSON.stringify(shotEnvelope)}`);
    }
    const jpgBytes = Buffer.from(shotEnvelope.result.base64, "base64");
    expect(jpgBytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(jpgBytes.length).toBeLessThanOrEqual(1_500_000);
  }, 120_000);
});
