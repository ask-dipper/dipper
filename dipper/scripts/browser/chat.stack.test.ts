// Browser E2E: real chat panel -> SSE stream -> real server -> scripted agent -> live Acme Cube
// query and write-confirmation flow, plus conversation persistence across reloads.
import {
  contextFor,
  fieldsOf,
  memoryStores,
  postgresStores,
  readTestStack,
  runCommand,
} from "@dipper/core";
import { describe, expect, onTestFinished, test } from "bun:test";
import { copyAcmeRepo, openBrowser, openChat, sendChat } from "../test/browser.ts";

describe("browser chat end-to-end", () => {
  test("an interrupted reply shows progress and only offers Try again after the last retry", async () => {
    const dropped = { error: "terminated" };
    const browser = await openBrowser({
      email: "maya@acme.com",
      replies: [dropped, "Six orders.", dropped, dropped, dropped, dropped],
    });
    await browser.goto("/");
    const { page } = browser;
    const panel = await openChat(page);
    const progress = panel.getByText("Connection interrupted. Trying again…");
    const problem = panel.getByRole("alert");

    await sendChat(panel, "How many orders came in?");
    await progress.waitFor();
    expect(await panel.getByText("Thinking…").count()).toBe(0);
    expect(await problem.count()).toBe(0);
    await panel.getByText("Six orders.").waitFor();
    expect(await progress.count()).toBe(0);
    expect(await problem.count()).toBe(0);

    await sendChat(panel, "What about yesterday?");
    await progress.waitFor();
    expect(await problem.count()).toBe(0);
    await problem.getByRole("button", { name: "Try again" }).waitFor();
    expect(await problem.innerText()).toContain("The connection to the AI model was interrupted.");
    expect(await progress.count()).toBe(0);
    expect(browser.errors).toEqual([]);
  }, 90_000);

  test("streams a live Cube query answer, confirms a write, and persists after reload", async () => {
    const repoDir = await copyAcmeRepo();
    const browser = await openBrowser({
      email: "maya@acme.com",
      repoDir,
      replies: [
        {
          tool: "run_command",
          args: {
            command: "query.run",
            input: { measures: ["orders.count"] },
          },
        },
        "Acme has processed orders in the live Cube.",
        {
          tool: "run_command",
          args: { command: "command.describe", input: { name: "app.set" } },
        },
        {
          tool: "run_command",
          args: {
            command: "app.set",
            input: { app: "weekly-sales", title: "Sales by week" },
          },
        },
        "Renamed Weekly sales to Sales by week.",
      ],
    });
    const { page } = browser;

    await browser.goto("/");
    const panel = await openChat(page);
    await sendChat(panel, "How many orders has Acme processed?");

    await panel
      .getByText("Acme has processed orders in the live Cube.")
      .waitFor({ timeout: 30_000 });

    // Second turn triggers a write command that requires explicit confirmation in the UI.
    await sendChat(panel, "Rename Weekly sales to Sales by week.");

    const questions = panel.getByRole("form", { name: "The agent's questions" });
    await questions.waitFor({ timeout: 30_000 });
    await questions.getByRole("button", { name: "Allow", exact: true }).click();

    await panel.getByText("Renamed Weekly sales to Sales by week.").waitFor({ timeout: 30_000 });

    // Navigate to the renamed app to confirm the confirmed write persisted to the repo and API,
    // then reopen the saved conversation from Recent history.
    await browser.goto("/apps/weekly-sales");
    await page.getByRole("heading", { name: "Sales by week" }).waitFor({ timeout: 30_000 });
    await openChat(page);
    await panel.getByRole("button", { name: /^Recent/i }).click();
    await page
      .getByRole("navigation", { name: "Your conversations" })
      .getByRole("button", { name: /^How many orders has Acme processed/u })
      .click();
    await panel.getByText("Renamed Weekly sales to Sales by week.").waitFor({ timeout: 20_000 });
    expect(await panel.getByText("Acme has processed orders in the live Cube.").isVisible()).toBe(
      true,
    );

    expect(browser.errors).toEqual([]);
  }, 120_000);

  test("declining a write confirmation leaves the app unchanged", async () => {
    const repoDir = await copyAcmeRepo();
    const browser = await openBrowser({
      email: "maya@acme.com",
      repoDir,
      replies: [
        {
          tool: "run_command",
          args: { command: "command.describe", input: { name: "app.set" } },
        },
        {
          tool: "run_command",
          args: {
            command: "app.set",
            input: { app: "weekly-sales", title: "Should not rename" },
          },
        },
        "Okay, left Weekly sales unchanged.",
      ],
    });
    const { page } = browser;

    await browser.goto("/");
    const panel = await openChat(page);
    await sendChat(panel, "Rename Weekly sales.");

    const questions = panel.getByRole("form", { name: "The agent's questions" });
    await questions.waitFor({ timeout: 30_000 });
    await questions
      .getByRole("button", { name: /^Don't/i })
      .first()
      .click();

    await panel.getByText("Okay, left Weekly sales unchanged.").waitFor({ timeout: 30_000 });

    await browser.goto("/apps/weekly-sales");
    await page.getByRole("heading", { name: "Weekly sales" }).waitFor({ timeout: 30_000 });
    expect(browser.errors).toEqual([]);
  }, 120_000);

  test("renders an inline answer chart inside the chat panel", async () => {
    const browser = await openBrowser({
      email: "maya@acme.com",
      replies: [
        {
          tool: "run_command",
          args: {
            command: "answer.chart",
            input: {
              line: "Monthly net revenue",
              how: "Adds up net revenue by month.",
              chart: { type: "bar", x: "month", y: ["revenue"] },
              source: {
                table: {
                  columns: [
                    { name: "month", title: "Month", type: "string" },
                    { name: "revenue", title: "Net revenue", type: "number", format: "currency" },
                  ],
                  rows: [
                    { month: "2026-01", revenue: 12000 },
                    { month: "2026-02", revenue: 18500 },
                  ],
                  truncated: false,
                },
              },
            },
          },
        },
        "Revenue climbed from $12,000 in January to $18,500 in February.",
      ],
    });
    const { page } = browser;

    await browser.goto("/");
    const panel = await openChat(page);
    await sendChat(panel, "Chart monthly net revenue.");

    await panel.getByText("Monthly net revenue").first().waitFor({ timeout: 30_000 });
    const answer = panel.getByRole("region", { name: "Monthly net revenue" });
    const bars = answer.locator("svg [data-bar-index]");
    await bars.nth(1).waitFor({ timeout: 20_000 });
    expect(await bars.count()).toBe(2);
    await panel
      .getByText("Revenue climbed from $12,000 in January to $18,500 in February.")
      .waitFor({ timeout: 20_000 });

    expect(browser.errors).toEqual([]);
  }, 120_000);
});

test("shows the evidence and the exact original before publishing a correction from chat", async () => {
  const repoDir = await copyAcmeRepo();
  const stack = readTestStack();
  const auth = { secret: "s".repeat(32) };
  const fail = (error: unknown) => {
    throw error;
  };
  const db = await postgresStores(stack.databaseUrl, fail, { makeTables: true });
  onTestFinished(db.close);
  const stores = { ...memoryStores(fail, { testAudit: true }), notes: db.notes };
  const email = "maya@acme.com";
  const context = await contextFor(
    { ...stack, repoDir, auth },
    email,
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  const run = async (name: string, input: object) => {
    const reply = await runCommand(name, input, context);
    if (!reply.ok) {
      throw new Error(reply.error.message);
    }
    return fieldsOf(reply.result);
  };
  await run("subject.initialize", {});
  const app = await run("subject.resolve", { kind: "app", name: "weekly-sales" });
  const evidence = [{ kind: "app", id: app.get("id"), relation: "supports" }];
  const original = await run("note.create", {
    title: "Why sales is small",
    text: "Kept small for tablets.",
  });
  const corrects = { id: original.get("id"), revision: original.get("revision") };
  await run("note.publish", corrects);
  const draft = await run("note.create", {
    title: "Phones, not tablets",
    text: "Kept small for phones.",
    evidence,
    corrects,
  });
  const input = { id: String(draft.get("id")), revision: String(draft.get("revision")) };
  const browser = await openBrowser({
    email,
    repoDir,
    auth,
    stores,
    replies: [
      {
        tool: "run_command",
        args: { command: "command.describe", input: { name: "note.publish" } },
      },
      { tool: "run_command", args: { command: "note.publish", input } },
      "Published the note.",
    ],
  });
  await browser.goto("/");
  const panel = await openChat(browser.page);
  await sendChat(panel, "Publish my note.");
  const questions = panel.getByRole("form", { name: "The agent's questions" });
  await questions
    .getByText(`Evidence (supports): weekly-sales (app) ${String(app.get("id"))}`, { exact: false })
    .waitFor({ timeout: 30_000 });
  await questions
    .getByText('Original excerpt: "Kept small for tablets."', { exact: false })
    .waitFor();
  await questions.getByText(String(corrects.revision), { exact: false }).waitFor();
  await questions.getByRole("button", { name: "Allow", exact: true }).click();
  await panel.getByText("Published the note.").waitFor({ timeout: 30_000 });
  expect((await run("note.get", input)).get("state")).toBe("published");
  expect(browser.errors).toEqual([]);
}, 90_000);
