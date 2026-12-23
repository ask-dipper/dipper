// The first release check in concept/spreadsheets.md. Only the AI model is scripted.
// All values come from Acme's real Cube and the grid, including the viewer's copy.
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "bun:test";
import { chromium, type Page, type Response } from "playwright";
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import { scriptedAgent, type ScriptedReply } from "@dipper/agent/testing";
import { contextFor, readTestStack, runCommand, toolEnv, type Config } from "@dipper/core";
import {
  CommandEnvelope,
  OpenedApp,
  WarehousePreview,
  WarehouseRefresh,
  WorkbookCreated,
  type Workbook,
} from "@dipper/core/browser";
import { closeServers, startTestServer } from "@dipper/server/testing";
import { eventually } from "../test/eventually.ts";

const title = "Acme operating plan";
const owner = "priya@acme.com";
const reader = "sam@acme.com";
const formula = "=ROUND(Actuals!C2*(1+Assumptions!B2),2)";
const source = {
  layout: "monthly",
  dataset: {
    measures: ["orders.order_value"],
    dimensions: ["orders.sales_channel"],
    timeDimension: { dimension: "orders.ordered_at", granularity: "month" },
    order: [["orders.sales_channel", "desc"]],
  },
  // Acme can refund an order up to 30 days later. Use a settled month for exact values.
  dates: { operator: "between", start: "2026-09-01", end: "2026-09-30" },
};
const original = "$59,745.09",
  revised = "$60,319.56";
interface Plan {
  app: string;
  revision: number;
  sheetId: string;
  preview: string;
}
type Tool = Extract<ScriptedReply, { tool: string }>;
function command(name: string, input: Tool["args"]): Tool {
  return { tool: "run_command", args: { command: name, input } };
}
function growth(plan: Plan) {
  return [
    () =>
      command("app.workbook.read", {
        app: plan.app,
        revision: plan.revision,
        sheetId: plan.sheetId,
        range: "B2",
      }),
    () =>
      command("app.workbook.edit", {
        app: plan.app,
        revision: plan.revision,
        purpose: "Set growth to 5%",
        ops: [
          { op: "setCells", sheetId: plan.sheetId, cells: { B2: { value: 0.05, format: "0%" } } },
        ],
      }),
    "I changed the assumption in the draft.",
  ];
}

async function acme(plan: Plan) {
  const config = readTestStack();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-plan-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  const repoDir = join(dataDir, "repo");
  const skip = new Set(
    [".git", "generator", "orchestration", "transform"].map((dir) => join(config.repoDir, dir)),
  );
  await cp(config.repoDir, repoDir, { recursive: true, filter: (path) => !skip.has(path) });
  const agent = await scriptedAgent({
    repoDir,
    dataDir,
    cube: config.cube,
    apiUrl: config.cube.apiUrl,
    replies: [
      command("command.describe", { name: "app.workbook.preview" }),
      () => command("app.workbook.preview", { app: plan.app, revision: 1, source }),
      () =>
        command("app.workbook.edit", {
          app: plan.app,
          revision: 1,
          ops: [
            {
              op: "addWarehouse",
              sheetId: "actuals",
              name: "Actuals",
              source,
              preview: plan.preview,
            },
          ],
        }),
      "I added the Actuals tab.",
      ...growth(plan),
      ...growth(plan),
    ],
    onCommand({ command: name, envelope }) {
      if (
        name === "app.workbook.preview" &&
        envelope.ok &&
        Value.Check(WarehousePreview, envelope.result)
      ) {
        plan.preview = envelope.result.preview;
      }
    },
  });
  const settings = { ...config, repoDir, dataDir, webUrl: "http://127.0.0.1:0" };
  const { origin } = await startTestServer({ agent }, settings);
  onTestFinished(closeServers);
  const browser = await chromium.launch({ env: toolEnv("chromium") });
  onTestFinished(async () => browser.close());
  const open = async (email: string, path: string) => {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 880 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    page.setDefaultTimeout(30000);
    await page.goto(`${origin}/apps${path}?as=${email}&bar=off`);
    return page;
  };
  return { settings, open };
}

async function resultOf(response: Response) {
  const reply: unknown = await response.json();
  if (!Value.Check(CommandEnvelope, reply)) {
    throw new Error("Invalid command response");
  }
  if (!reply.ok) {
    throw new Error(reply.error.message);
  }
  return reply.result;
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
async function execute(page: Page, name: string, action: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`/commands/${name}`)),
    action(),
  ]);
  return resultOf(response);
}
async function grid(page: Page, tab?: string) {
  const panel = page.getByRole("tabpanel", tab !== undefined ? { name: tab, exact: true } : {});
  await panel.locator("canvas").first().waitFor({ state: "attached" });
  await page.getByText("Opening spreadsheet…").waitFor({ state: "hidden" });
}
async function choose(page: Page, tab: string) {
  await page.getByRole("tab", { name: tab, exact: true }).click();
  await grid(page, tab);
}
async function add(page: Page, name: string) {
  await button(page, "Add sheet").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function create(page: Page) {
  await button(page, "New app").click();
  await page.getByRole("menuitem", { name: /^Spreadsheet\b/ }).click();
  await page.getByLabel("Name", { exact: true }).fill(title);
  const created = await execute(page, "app.workbook.create", async () =>
    button(page, "Create spreadsheet").click(),
  );
  if (!Value.Check(WorkbookCreated, created)) {
    throw new Error("Missing spreadsheet id");
  }
  await grid(page);
  return created.app;
}
async function share(page: Page) {
  await button(page, `Settings for ${title}`).click();
  await page.getByRole("menuitem", { name: "Visibility…" }).click();
  await page.getByRole("checkbox", { name: /marketing/ }).click();
  await execute(page, "app.set", async () => button(page, "Save").click());
  await page.getByRole("dialog").waitFor({ state: "hidden" });
}

const chat = (page: Page) => page.locator('aside[aria-label="Ask Dipper"]');
async function ask(page: Page, message: string) {
  const panel = chat(page);
  const input = panel.locator('[contenteditable="true"]').last();
  await input.click();
  await page.keyboard.insertText(message);
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  const approve = panel.getByRole("radio", { name: /^Allow\b/ });
  await approve.waitFor();
  return approve;
}
async function closeChat(page: Page) {
  const panel = chat(page);
  await panel.getByRole("button", { name: /close/i }).first().click();
  await panel.waitFor({ state: "hidden" });
}

async function actuals(page: Page) {
  await add(page, "Warehouse data");
  const approve = await ask(
    page,
    "Add September 2026 order value by sales channel as a monthly pivot with web first.",
  );
  const sample = chat(page).getByRole("table", { name: "Warehouse preview" });
  await sample.waitFor();
  expect(await sample.innerText()).toContain("web");
  expect(await page.getByRole("tab", { name: "Actuals" }).count()).toBe(0);
  await approve.click();
  await page.getByRole("tab", { name: "Actuals" }).waitFor();
  await closeChat(page);
  await choose(page, "Actuals");
  await page.getByText("Read-only", { exact: true }).waitFor();
}
async function snapshotTabs(page: Page) {
  await button(page, "Make editable copy").click();
  await execute(page, "app.workbook.edit", async () => button(page, "Create copy").click());
  await grid(page, "Actuals copy");
  const copyTab = page.getByRole("tab", { name: "Actuals copy", exact: true });
  const sourceTab = page.getByRole("tab", { name: "Actuals", exact: true });
  await sourceTab.click({ button: "right" });
  await execute(page, "app.workbook.edit", async () =>
    page.getByRole("menuitem", { name: "Move left" }).click(),
  );
  await button(page, "Undo sheet change").waitFor();
  expect(await page.getByRole("tab").allTextContents()).toEqual([
    "Actuals",
    "Sheet1",
    "Actuals copy",
  ]);
  await grid(page, "Actuals copy");
  await execute(page, "app.workbook.edit", async () => button(page, "Undo sheet change").click());
  await page.locator('main[aria-busy="false"]').waitFor();
  expect(await page.getByRole("tab").allTextContents()).toEqual([
    "Sheet1",
    "Actuals",
    "Actuals copy",
  ]);
  await copyTab.click({ button: "right" });
  await page.getByRole("menuitem", { name: /Delete sheet/ }).click();
  await execute(page, "app.workbook.edit", async () => button(page, "Delete sheet").click());
  await copyTab.waitFor({ state: "detached" });
  await grid(page, "Actuals");
}

async function assumptions(page: Page) {
  await add(page, "Upload CSV");
  await page.getByLabel("CSV file").setInputFiles({
    name: "Assumptions.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Channel,Growth\nweb,4%\n"),
  });
  await page.getByText("Percent", { exact: true }).waitFor();
  await execute(page, "app.workbook.edit", async () => button(page, "Import sheet").click());
  await grid(page, "Assumptions");
}

// The grid is a canvas. Select the center of B2, below the optional editing toolbar.
async function selectB2(page: Page, viewer = false) {
  const panel = page.getByRole("tabpanel");
  // Wait for the name box as well as the canvas. The first frame can still be applying A1.
  const address = panel.locator("input:not([aria-label])").first();
  await address.waitFor();
  await eventually(
    async () => {
      await panel.click({ position: { x: 224, y: viewer ? 89 : 129 } });
      expect(await address.inputValue()).toBe("B2");
    },
    { timeout: 5000 },
  );
}
async function clipboard(page: Page) {
  return page.evaluate(async () => navigator.clipboard.readText());
}
async function copy(page: Page, viewer = false) {
  await selectB2(page, viewer);
  await page.evaluate(async () => navigator.clipboard.writeText("unchanged"));
  await page.keyboard.press("ControlOrMeta+c");
}
async function expectCell(page: Page, amount: string, viewer = false) {
  await copy(page, viewer);
  await eventually(
    async () => {
      expect((await clipboard(page)).trim()).toBe(amount);
    },
    { timeout: 10000 },
  );
}

async function review(page: Page) {
  await button(page, "Review draft").click();
  const dialog = page.getByRole("dialog", { name: "Review draft" });
  await dialog.getByRole("button", { name: "Publish" }).waitFor();
  return dialog;
}
async function resolveDraft(page: Page, decision: "Publish" | "Discard draft") {
  if (decision === "Discard draft") {
    await button(page, "Discard…").click();
  }
  const commandName = decision === "Publish" ? "app.publish" : "app.discard";
  await execute(page, commandName, async () => button(page, decision).click());
  await button(page, "Review draft").waitFor({ state: "hidden" });
  await grid(page, "Sheet1");
}
async function forecast(page: Page) {
  await choose(page, "Sheet1");
  await selectB2(page);
  await execute(page, "app.workbook.edit", async () => {
    await page.keyboard.type(formula, { delay: 15 });
    await page.keyboard.press("Enter");
  });
  await expectCell(page, "59745.09");
  await button(page, "Named ranges").click();
  await button(page, "Name selected cells").click();
  await page.getByLabel("Range name").fill("web_revenue");
  await page.getByRole("checkbox", { name: "Protect this range" }).click();
  await execute(page, "app.workbook.edit", async () => button(page, "Save range").click());
  await review(page);
  await resolveDraft(page, "Publish");
}

async function published(settings: Config, app: string): Promise<Workbook> {
  const result = await runCommand(
    "app.get",
    { app },
    await contextFor(settings, owner, { name: "cli", via: "process", scope: "write" }),
  );
  if (
    !result.ok ||
    !Value.Check(OpenedApp, result.result) ||
    !("layout" in result.result) ||
    !result.result.workbook
  ) {
    throw new Error("Missing published spreadsheet");
  }
  return result.result.workbook;
}

async function lockSheet(page: Page) {
  const tab = page.getByRole("tab", { name: "Sheet1", exact: true });
  await tab.click({ button: "right" });
  await execute(page, "app.workbook.edit", async () =>
    page.getByRole("menuitem", { name: "Lock sheet", exact: true }).click(),
  );
  const locked = page.getByText("Sheet locked", { exact: true });
  await locked.waitFor();
  await button(page, "Sheet menu for Sheet1").click();
  await execute(page, "app.workbook.edit", async () =>
    page.getByRole("menuitem", { name: "Unlock sheet", exact: true }).click(),
  );
  await locked.waitFor({ state: "hidden" });
  await grid(page, "Sheet1");
}

// A resized C ends past x=432. After moving it right, the same point must
// select D. A stale canvas can show the right cells with the old hit targets.
async function moveSizedColumn(page: Page) {
  await selectB2(page);
  const panel = page.getByRole("tabpanel");
  const canvas = panel.locator("canvas").last();
  const originalCanvas = await canvas.elementHandle();
  const address = panel.locator("input:not([aria-label])").first();
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Missing spreadsheet canvas");
  }
  const { x } = box;
  const y = box.y + 10;
  async function hit(column: "C" | "D") {
    await page.mouse.click(x + 432, y);
    await eventually(
      async () => {
        expect(await address.inputValue()).toBe(`${column}:${column}`);
      },
      { timeout: 5000 },
    );
    expect(await originalCanvas.evaluate((node) => node.isConnected)).toBe(true);
  }
  // Moving from the header onto its edge gives Univer a chance to
  // display the resize handle before the drag starts.
  await eventually(
    async () => {
      await page.mouse.move(x + 380, y);
      await page.mouse.move(x + 406, y, { steps: 5 });
      expect(await canvas.evaluate((element) => element.style.cursor)).toBe("col-resize");
    },
    { timeout: 5000 },
  );
  await execute(page, "app.workbook.edit", async () => {
    await page.mouse.down();
    await page.mouse.move(x + 468, y, { steps: 18 });
    await page.mouse.up();
  });
  await hit("C");
  await page.mouse.click(x + 317, y, { button: "right" });
  await execute(page, "app.workbook.edit", async () =>
    page.getByRole("menuitem", { name: "Move right", exact: true }).click(),
  );
  await button(page, "Undo sheet change").waitFor();
  await hit("D");
  await execute(page, "app.workbook.edit", async () => button(page, "Undo sheet change").click());
  await hit("C");
}

async function moveForecast(page: Page, settings: Config, app: string) {
  await selectB2(page);
  // Drag row 2 below row 3. The canvas has a 20px header and 28px rows.
  const canvas = page.getByRole("tabpanel").locator("canvas").last();
  const originalCanvas = await canvas.elementHandle();
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Missing spreadsheet canvas");
  }
  const x = box.x + 22;
  const y = box.y + 62;
  await page.mouse.click(x, y);
  await button(page, "Rows").waitFor();
  const edit = await execute(page, "app.workbook.edit", async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 100, { steps: 18 });
    await page.mouse.up();
  });
  expect(edit).toMatchObject({
    undo: [{ op: "moveLines", axis: "row", start: 3, count: 1, to: 2 }],
    draft: { outputs: ["web_revenue"] },
  });
  const context = await contextFor(settings, owner, {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const pending = await runCommand("app.draft.get", { app }, context);
  expect(pending).toMatchObject({
    result: { app: { workbook: { ranges: [{ name: "web_revenue", range: "B3" }] } } },
  });
  expect((await published(settings, app)).ranges?.[0]?.range).toBe("B2");
  await button(page, "Undo sheet change").waitFor();
  expect(await originalCanvas.evaluate((node) => node.isConnected)).toBe(true);
  await execute(page, "app.workbook.edit", async () => button(page, "Undo sheet change").click());
  await button(page, "Review draft").waitFor({ state: "hidden" });
  await grid(page, "Sheet1");
  expect(await originalCanvas.evaluate((node) => node.isConnected)).toBe(true);
  await expectCell(page, "59745.09");
}

async function draft(page: Page, settings: Config, plan: Plan) {
  const book = await published(settings, plan.app);
  const tab = book.sheets.find((s) => s.name === "Assumptions");
  if (!tab) {
    throw new Error("Missing imported assumptions");
  }
  plan.sheetId = tab.id;
  plan.revision = book.revision;
  await choose(page, "Assumptions");
  await selectB2(page);
  await button(page, "Ask").click();
  const approve = await ask(page, "Set this input to 5%. Which forecast changes?");
  await chat(page).getByText(`Set growth to 5% in ${title}?`, { exact: true }).first().waitFor();
  await chat(page).getByText("Replace 1 cell on Assumptions.", { exact: true }).first().waitFor();
  await choose(page, "Sheet1");
  await approve.click();
  await button(page, "Review draft").waitFor();
  await closeChat(page);
  await choose(page, "Sheet1");
}

async function verifyDraft(page: Page, viewer: Page) {
  await expectCell(page, "60319.56");
  await execute(page, "app.workbook.edit", async () => button(page, "Currency").click());
  await page.reload();
  await grid(page);
  const restored = await page.getByRole("tabpanel").locator("canvas").last().elementHandle();
  await expectCell(page, revised);
  await viewer.reload();
  await grid(viewer);
  await expectCell(viewer, original, true);
  expect(await button(viewer, "Review draft").count()).toBe(0);
  await choose(viewer, "Assumptions");
  await expectCell(viewer, "4%", true);
  const changes = await review(page);
  const text = await changes.innerText();
  for (const field of ["web_revenue", "Assumptions!B2", "4%", "5%", original, revised]) {
    expect(text).toContain(field);
  }
  await resolveDraft(page, "Discard draft");
  await expectCell(page, original);
  expect(await restored.evaluate((node) => node.isConnected)).toBe(true);
}

/** Only the sort on the disposable test source changes. Keep every saved position intact. */
async function reversed(settings: Config, app: string) {
  const file = join(settings.repoDir, "apps", app, "app.yaml");
  const yaml = await readFile(file, "utf8");
  expect(yaml).not.toContain("57447.2");
  const saved = parseDocument(yaml);
  const path = ["workbook", "sheets", 1, "source", "dataset", "order", 0, 1];
  expect(saved.getIn(path)).toBe("desc");
  saved.setIn(path, "asc");
  await writeFile(file, saved.toString());
  const book = await published(settings, app);
  const warehouse = book.sheets.find((s) => s.kind === "warehouse");
  if (!warehouse) {
    throw new Error("Missing warehouse source");
  }
  const context = await contextFor(settings, owner, {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const result = await runCommand(
    "app.workbook.preview",
    { app, revision: book.revision, source: warehouse.source },
    context,
  );
  expect(result).toMatchObject({
    ok: true,
    result: {
      sample: [
        ["pos", "Order value", 4002],
        ["web", "Order value", 57447.2],
      ],
    },
  });
}
async function refresh(page: Page, viewer: Page) {
  await page.reload();
  await grid(page);
  await choose(page, "Actuals");
  const canvas = await page.getByRole("tabpanel").locator("canvas").last().elementHandle();
  const answer = await execute(page, "app.workbook.refresh", async () =>
    button(page, "Refresh warehouse data").click(),
  );
  expect(Value.Check(WarehouseRefresh, answer)).toBe(true);
  expect(answer).toMatchObject({ status: "refreshed", affected: [] });
  await page.locator('main[aria-busy="false"]').waitFor();
  await grid(page, "Actuals");
  expect(await canvas.evaluate((node) => node.isConnected)).toBe(true);
  await choose(page, "Sheet1");
  await expectCell(page, revised);
  await viewer.reload();
  await grid(viewer);
  await expectCell(viewer, revised, true);
}

async function revoke(page: Page, viewer: Page) {
  await share(page);
  await copy(viewer, true);
  await viewer.getByText("Spreadsheet unavailable").waitFor();
  expect(await clipboard(viewer)).toBe("unchanged");
  expect(await viewer.getByRole("tabpanel").count()).toBe(0);
  await viewer.reload();
  await viewer.getByText("This page isn’t available").waitFor();
  expect(await viewer.locator("body").innerText()).not.toMatch(
    /web_revenue|60,?319|59,?745|57,?447/,
  );
}

test("Acme operating plan from Ask Dipper through publication, a reordered refresh and revocation", async () => {
  const plan: Plan = { app: "", sheetId: "", preview: "", revision: 1 };
  const { settings, open } = await acme(plan);
  const editor = await open(owner, "");
  plan.app = await create(editor);
  const canvas = await editor.getByRole("tabpanel").locator("canvas").last().elementHandle();
  const expectSameGrid = async () => {
    expect(await canvas.evaluate((node) => node.isConnected)).toBe(true);
  };
  await actuals(editor);
  await expectSameGrid();
  await snapshotTabs(editor);
  await expectSameGrid();
  await assumptions(editor);
  await expectSameGrid();
  await share(editor);
  await forecast(editor);
  await expectSameGrid();
  await lockSheet(editor);
  await expectSameGrid();
  await moveSizedColumn(editor);
  await moveForecast(editor, settings, plan.app);
  const viewer = await open(reader, `/${plan.app}`);
  await grid(viewer);
  await expectCell(viewer, "59745.09", true);
  await draft(editor, settings, plan);
  await expectSameGrid();
  await verifyDraft(editor, viewer);
  const restored = await editor.getByRole("tabpanel").locator("canvas").last().elementHandle();
  await draft(editor, settings, plan);
  await review(editor);
  await resolveDraft(editor, "Publish");
  expect(await restored.evaluate((node) => node.isConnected)).toBe(true);
  await viewer.reload();
  await grid(viewer);
  await expectCell(viewer, revised, true);
  await reversed(settings, plan.app);
  await refresh(editor, viewer);
  expect(await button(editor, "Review draft").count()).toBe(0);
  await revoke(editor, viewer);
}, 180000);
