// Governed custom app runtime commands (concept/custom-apps.md):
// app.custom.bundle, app.custom.dataset, and app.custom.query capability gates.
import { beforeEach, describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { CustomBundler } from "../apps/custom/bundler.ts";
import { CustomBundleResult } from "../apps/custom/schema.ts";
import { CommandError } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const fake = salesCube();
let repo: DraftsRepo;

const stubBundler: CustomBundler = async ({ entry, files }) =>
  Promise.resolve({
    code: `console.log(${JSON.stringify(entry)}); /* </script> */`,
    css: ".custom-root { color: #ff5a1f; }",
    hash: `hash-${String(Object.keys(files).length)}`,
  });

const APP_TSX = `export default function App() {
  return <main>Hello custom app</main>;
}
`;

beforeEach(async () => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.ordered_at", kind: "dimension" },
  ]);
  repo = await draftsRepo(fake.cube);
  await repo.run("omar@acme.com", "app.custom.create", {
    app: "margin-lab",
    title: "Margin Lab",
    datasets: {
      declared_ds: { measures: ["orders.count"] },
      undeclared_ds: { measures: ["orders.count"] },
    },
    capabilities: {
      datasets: ["declared_ds"],
      queries: ["orders.count", "orders.ordered_at"],
    },
    files: { "src/App.tsx": APP_TSX },
  });
  const pub = await repo.run("omar@acme.com", "app.publish", { app: "margin-lab", version: 1 });
  if (!pub.ok) {
    throw new Error("Setup publish failed");
  }
  const shared = await repo.run("omar@acme.com", "app.set", {
    app: "margin-lab",
    visibility: "workspace",
  });
  if (!shared.ok) {
    throw new Error("Setup share failed");
  }
});

describe("app.custom.bundle", () => {
  it("renders sandboxed HTML with strict no-network CSP, unique nonce, escaped script end, and CSS", async () => {
    const ctx = { ...repo.as("sam@acme.com"), bundleCustomApp: stubBundler };
    const first = await runCommand("app.custom.bundle", { app: "margin-lab" }, ctx);
    const second = await runCommand("app.custom.bundle", { app: "margin-lab" }, ctx);
    expect(first).toMatchObject({
      ok: true,
      result: { id: "margin-lab", draft: false, runtime: "v1", hash: "hash-1" },
    });
    if (
      !first.ok ||
      !second.ok ||
      !Value.Check(CustomBundleResult, first.result) ||
      !Value.Check(CustomBundleResult, second.result)
    ) {
      throw new Error("Expected both bundles to succeed.");
    }
    const html1 = first.result.html;
    const html2 = second.result.html;
    expect(html1).toContain("default-src 'none'");
    expect(html1).toContain("connect-src 'none'");
    expect(html1).toContain(".custom-root { color: #ff5a1f; }");
    expect(html1).toContain("<\\/script>");
    expect(html1).not.toBe(html2); // Fresh cryptographic nonce on each render.
  });

  it("allows editors to bundle drafts and blocks viewers from reading drafts", async () => {
    await repo.run("omar@acme.com", "app.custom.edit", {
      app: "margin-lab",
      files: { "src/App.tsx": "export default function App() { return <div>v2</div>; }" },
    });
    const viewerDraft = await runCommand(
      "app.custom.bundle",
      { app: "margin-lab", draft: true },
      { ...repo.as("sam@acme.com"), bundleCustomApp: stubBundler },
    );
    expect(viewerDraft).toMatchObject({ ok: false, error: { code: "forbidden" } });

    const editorDraft = await runCommand(
      "app.custom.bundle",
      { app: "margin-lab", draft: true },
      { ...repo.as("omar@acme.com"), bundleCustomApp: stubBundler },
    );
    expect(editorDraft).toMatchObject({ ok: true, result: { draft: true } });
  });

  it("returns not_set_up when no bundler is wired on context", async () => {
    const res = await repo.run("sam@acme.com", "app.custom.bundle", { app: "margin-lab" });
    expect(res).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });
});

describe("app.custom.check", () => {
  const checked = async (bundleCustomApp?: CustomBundler) =>
    runCommand(
      "app.custom.check",
      { app: "margin-lab" },
      { ...repo.as("omar@acme.com"), bundleCustomApp },
    );

  it("compiles the code where this process can", async () => {
    expect(await checked(stubBundler)).toMatchObject({
      ok: true,
      result: { ok: true, compiled: true, problems: [] },
    });
  });

  it("reports a compile error as a problem", async () => {
    const broken: CustomBundler = async () =>
      Promise.reject(new CommandError("invalid_input", "Custom app failed to compile: line 2."));
    expect(await checked(broken)).toMatchObject({
      ok: true,
      result: { ok: false, compiled: false, problems: ["Custom app failed to compile: line 2."] },
    });
  });

  it("says when it can't compile, so a pass isn't taken for a compile", async () => {
    expect(await checked()).toMatchObject({
      ok: true,
      result: { compiled: false, notCompiled: matching(/can't compile/u) },
    });
  });
});

const countReply = (value: number) => ({
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": value }],
});

describe("app.custom.dataset", () => {
  it("runs a declared dataset and refuses undeclared datasets", async () => {
    fake.replies.push(countReply(42));
    const ok = await repo.run("sam@acme.com", "app.custom.dataset", {
      app: "margin-lab",
      dataset: "declared_ds",
    });
    expect(ok).toMatchObject({ ok: true, result: { current: { rows: [{ "orders.count": 42 }] } } });

    const blocked = await repo.run("sam@acme.com", "app.custom.dataset", {
      app: "margin-lab",
      dataset: "undeclared_ds",
    });
    expect(blocked).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("supports fixed dataset date ranges (phrase, DateRangeValue, tuple) with no date_range input", async () => {
    await repo.run("omar@acme.com", "app.custom.create", {
      app: "rolling-lab",
      title: "Rolling Lab",
      datasets: {
        l12m: {
          measures: ["orders.count"],
          timeDimension: {
            dimension: "orders.ordered_at",
            granularity: "month",
            dateRange: "last 12 months",
          },
        },
        l30d: {
          measures: ["orders.count"],
          timeDimension: {
            dimension: "orders.ordered_at",
            granularity: "day",
            dateRange: { operator: "in_last", count: 30, unit: "day" },
          },
        },
        q1: {
          measures: ["orders.count"],
          timeDimension: {
            dimension: "orders.ordered_at",
            granularity: "month",
            dateRange: ["2025-01-01", "2025-03-31"],
          },
        },
      },
      capabilities: { datasets: ["l12m", "l30d", "q1"] },
      files: { "src/App.tsx": APP_TSX },
    });
    expect(
      await repo.run("omar@acme.com", "app.custom.check", { app: "rolling-lab", draft: true }),
    ).toMatchObject({ ok: true, result: { ok: true, problems: [] } });
    expect(
      await repo.run("omar@acme.com", "app.publish", { app: "rolling-lab", version: 1 }),
    ).toMatchObject({ ok: true });

    fake.queries.length = 0;
    fake.replies.push(countReply(10), countReply(5), countReply(20));
    expect(
      await repo.run("omar@acme.com", "app.custom.dataset", {
        app: "rolling-lab",
        dataset: "l12m",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await repo.run("omar@acme.com", "app.custom.dataset", {
        app: "rolling-lab",
        dataset: "l30d",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await repo.run("omar@acme.com", "app.custom.dataset", { app: "rolling-lab", dataset: "q1" }),
    ).toMatchObject({ ok: true });
    const WireQuery = Type.Object({
      timeDimensions: Type.Optional(
        Type.Array(
          Type.Object({
            dimension: Type.String(),
            granularity: Type.Optional(Type.String()),
            dateRange: Type.Optional(Type.Tuple([Type.String(), Type.String()])),
          }),
        ),
      ),
    });
    const parsed = fake.queries.map((query) => Value.Parse(WireQuery, query));
    expect(parsed).toHaveLength(3);
    expect(parsed[2]).toMatchObject({
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          granularity: "month",
          dateRange: ["2025-01-01", "2025-03-31"],
        },
      ],
    });
    expect(parsed[0]?.timeDimensions?.[0]?.dateRange).toHaveLength(2);
    expect(parsed[1]?.timeDimensions?.[0]?.dateRange).toHaveLength(2);
  });
});

describe("app.custom.query", () => {
  it("runs queries within capabilities.queries (including order tuples with granularities) and blocks undeclared members", async () => {
    fake.replies.push(countReply(17));
    const ok = await repo.run("sam@acme.com", "app.custom.query", {
      app: "margin-lab",
      query: {
        measures: ["orders.count"],
        order: [
          ["orders.count", "desc"],
          ["orders.ordered_at.month", "asc"],
        ],
      },
    });
    expect(ok).toMatchObject({ ok: true, result: { rows: [{ "orders.count": 17 }] } });
    // The envelope says how current the rows are, as a dataset's does (null: not known here).
    expect(ok).toHaveProperty("asOf", null);

    const blockedOrder = await repo.run("sam@acme.com", "app.custom.query", {
      app: "margin-lab",
      query: { measures: ["orders.count"], order: [["orders.cogs", "desc"]] },
    });
    expect(blockedOrder).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(blockedOrder).toHaveProperty("error.message", expect.stringContaining("orders.cogs"));

    const blocked = await repo.run("sam@acme.com", "app.custom.query", {
      app: "margin-lab",
      query: { measures: ["orders.count", "orders.cogs"] },
    });
    expect(blocked).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(blocked).toHaveProperty("error.message", expect.stringContaining("orders.cogs"));
  });
});
