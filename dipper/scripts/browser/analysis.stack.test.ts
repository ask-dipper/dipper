// Browser E2E: a developer keeps a chat answer as an analysis, sees its steps run on Acme's
// warehouse and in the sandbox, and runs them again from the page. Only the model's replies are
// scripted (concept/analyses.md).
import { expect, test } from "bun:test";
import type { ScriptedReply } from "@dipper/agent/testing";
import { memoryStores } from "@dipper/core";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { copyAcmeRepo, openBrowser, openChat, sendChat } from "../test/browser.ts";

const app = "slow-returns";

type Json = Extract<ScriptedReply, { readonly tool: string }>["args"][string];

const run = (command: string, input: Json): ScriptedReply => ({
  tool: "run_command",
  args: { command, input },
});

const answer = run("answer.chart", {
  line: "Returns by outcome",
  chart: { type: "bar", x: "outcome", y: ["returns"] },
  source: {
    table: {
      columns: [
        { name: "outcome", title: "Outcome", type: "string" },
        { name: "returns", title: "Returns", type: "number" },
      ],
      rows: [
        { outcome: "refund", returns: 30 },
        { outcome: "exchange", returns: 12 },
      ],
      truncated: false,
    },
  },
});

const described = (name: string) => run("command.describe", { name });

const steps = [
  {
    op: "component.add",
    component: {
      id: "answer",
      type: "markdown",
      text: "Most returns end in a refund, however long the order took to come back.",
    },
  },
  {
    op: "dataset.add",
    name: "returns_by_week",
    dataset: {
      source: "warehouse",
      sql: "select return_outcome as outcome, days_since_order // 7 as weeks, count(*) as returns\nfrom lake.marts.fct_loop_returns\nwhere days_since_order is not null\ngroup by 1, 2\norder by 1, 2",
    },
  },
  {
    op: "dataset.add",
    name: "by_outcome",
    dataset: {
      source: "derived",
      sql: "select outcome, sum(returns) as returns from returns_by_week group by 1 order by 2 desc",
    },
  },
  {
    op: "component.add",
    component: {
      id: "outcomes",
      type: "bar",
      title: "Returns by outcome",
      dataset: "by_outcome",
      x: "outcome",
      y: ["returns"],
    },
  },
  {
    op: "dataset.add",
    name: "typical_wait",
    dataset: {
      source: "python",
      tables: { returns: "returns_by_week" },
      code: 'import pandas as pd\n\n\ndef run(returns: pd.DataFrame) -> pd.DataFrame:\n    """The average number of weeks before each kind of return."""\n    returns["waited"] = returns["weeks"] * returns["returns"]\n    totals = returns.groupby("outcome", as_index=False)[["waited", "returns"]].sum()\n    totals["average_weeks"] = totals["waited"] / totals["returns"]\n    return totals[["outcome", "average_weeks"]]\n',
    },
  },
];

test("a developer keeps an answer as an analysis and runs it again from its page", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const browser = await openBrowser({
    email: "dev@acme.com",
    repoDir: await copyAcmeRepo(),
    stores,
    cubeDrafts: true,
    replies: [
      answer,
      "Most returns end in a refund.",
      described("app.create"),
      run("app.create", { app, title: "How do returns end?", analysis: true }),
      described("app.edit"),
      run("app.edit", { app, ops: steps }),
      described("analysis.run"),
      run("analysis.run", { app, draft: true }),
      "It’s kept as How do returns end?",
    ],
  });
  const { page } = browser;
  await browser.goto("/");
  const panel = await openChat(page);
  await sendChat(panel, "How do returns end?");
  await panel.getByRole("button", { name: "Keep as an analysis" }).click();
  await panel.getByText("It’s kept as How do returns end?").waitFor({ timeout: 90_000 });

  await browser.goto(`/apps/${app}`);
  const step = (name: string) => page.getByRole("region", { name, exact: true });
  for (const name of ["returns_by_week", "by_outcome", "typical_wait"]) {
    await step(name)
      .getByText(/^\d+ rows?, ran /)
      .waitFor({ timeout: 30_000 });
  }
  await step("typical_wait").getByRole("cell", { name: "refund" }).waitFor();

  // Python stays as it ran until the step it reads runs again.
  const code = step("returns_by_week").getByRole("textbox", { name: "Code of returns_by_week" });
  await code.fill(
    "select return_outcome as outcome, 1 as weeks, count(*) as returns from lake.marts.fct_loop_returns group by 1",
  );
  await code.press("Control+Enter");
  await step("returns_by_week")
    .getByText(/^3 rows, ran /)
    .waitFor({ timeout: 30_000 });
  await step("typical_wait")
    .getByText(/Changed since\.$/)
    .waitFor();

  await page.getByRole("button", { name: "Add a step at the end" }).click();
  const adding = page.getByRole("dialog", { name: "Add a step" });
  await adding.getByRole("textbox").fill("waits");
  await adding.getByRole("button", { name: "SQL on the steps above" }).click();
  await step("waits").getByText("Not run yet").waitFor();
  await page.getByRole("button", { name: "Run waits" }).click();
  await step("waits").getByRole("button", { name: "Bars" }).click({ timeout: 60_000 });
  await step("waits").locator("svg [data-bar-index]").nth(2).waitFor();
  await step("waits").hover();
  await page.getByRole("button", { name: "Remove waits" }).click();
  await step("waits").waitFor({ state: "detached" });

  await page.getByRole("button", { name: "Add a step at the end" }).click();
  await adding.getByRole("button", { name: "Text" }).click();
  await page.getByRole("textbox", { name: "Text" }).fill("Gift cards are a **third** outcome.");
  await page.getByRole("button", { name: "Run all" }).click();
  const added = page.locator("strong", { hasText: "third" });
  await added.waitFor({ timeout: 30_000 });
  const last = await step("typical_wait").boundingBox();
  expect((await added.boundingBox())?.y).toBeGreaterThan(last?.y ?? Infinity);

  await page.getByRole("button", { name: "Run all", disabled: false }).waitFor();

  // Others see its rows without the code, and only the columns picked for them.
  const others = step("by_outcome").getByRole("group", { name: /others see$/ });
  await others.getByRole("button", { name: "outcome" }).click();
  await others.getByRole("button", { name: "outcome", pressed: true }).waitFor();
  await page.getByRole("button", { name: /^Publish/ }).click();
  await page.getByRole("complementary", { name: "Draft" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Edit", exact: true }).waitFor();
  await page.getByRole("button", { name: "Settings for How do returns end?" }).click();
  await page.getByRole("menuitem", { name: /Visibility/ }).click();
  const sees = page.getByRole("dialog", { name: "Who sees How do returns end?" });
  await sees.getByRole("radio", { name: /^Workspace/ }).click();
  await sees.getByRole("button", { name: "Save" }).click();
  await sees.waitFor({ state: "detached" });
  await browser.signInAs("sam@acme.com");
  await browser.goto(`/apps/${app}`);
  await step("typical_wait").getByRole("cell", { name: "[hidden]" }).first().waitFor();
  await step("by_outcome").getByText("Restricted").waitFor();
  expect(await page.getByRole("textbox", { name: /^Code of/ }).count()).toBe(0);
  expect(await page.getByRole("button", { name: /^(Run|Edit|Publish)/ }).count()).toBe(0);
  expect(browser.errors).toEqual([]);
}, 180_000);

test("a developer starts a blank analysis from New app and runs its first step", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const browser = await openBrowser({
    email: "dev@acme.com",
    repoDir: await copyAcmeRepo(),
    stores,
    cubeDrafts: true,
    replies: [],
  });
  const { page } = browser;
  await browser.goto("/apps");
  await page.getByRole("button", { name: "New app" }).click();
  await page.getByRole("menuitem", { name: /^Analysis/ }).click();
  const dialog = page.getByRole("dialog", { name: "New analysis" });
  await dialog.getByLabel("Name").fill("How many returns?");
  await dialog.getByRole("button", { name: "Create analysis" }).click();
  await page.getByRole("heading", { name: "How many returns?" }).waitFor();
  await page.getByRole("button", { name: /^Add a step/ }).click();
  const adding = page.getByRole("dialog", { name: "Add a step" });
  await adding.getByRole("textbox").fill("tables");
  await adding.getByRole("button", { name: "SQL on warehouse tables" }).click();
  await page.getByRole("button", { name: "Run tables" }).click();
  await page
    .getByRole("region", { name: "tables", exact: true })
    .getByText(/^\d+ rows?, ran /)
    .waitFor({ timeout: 30_000 });
  expect(browser.errors).toEqual([]);
}, 90_000);

test("an editor with the warehouse scope looks through its tables and shares an analysis", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const repoDir = await copyAcmeRepo();
  const access = join(repoDir, "access.yaml");
  const priya = "email: priya@acme.com, role: editor, groups: [marketing]";
  const people = await readFile(access, "utf8");
  expect(people).toContain(priya);
  await writeFile(access, people.replace(priya, `${priya}, scopes: [warehouse]`));
  const browser = await openBrowser({
    email: "priya@acme.com",
    repoDir,
    stores,
    cubeDrafts: true,
    replies: [],
  });
  const { page } = browser;
  await browser.goto("/data");
  const layers = page.getByRole("navigation", { name: "Layers of data" });
  await layers.getByRole("link", { name: "Models" }).click();
  await page.getByRole("button", { name: "Rows", exact: true }).click();
  await page.getByRole("cell").first().waitFor({ timeout: 30_000 });
  await layers.getByRole("link", { name: "Staging" }).click();
  await page.waitForURL(/\/data\/staging/);
  await page.getByRole("button", { name: "Lineage", exact: true }).click();
  await page.waitForURL(/view=lineage/);
  expect(await page.getByRole("button", { name: /Clean up|Publish/ }).count()).toBe(0);

  await browser.goto("/apps");
  await page.getByRole("button", { name: "New app" }).click();
  await page.getByRole("menuitem", { name: /^Analysis/ }).click();
  const dialog = page.getByRole("dialog", { name: "New analysis" });
  await dialog.getByLabel("Name").fill("Which returns are refunds?");
  await dialog.getByRole("button", { name: "Create analysis" }).click();
  await page.getByRole("button", { name: /^Add a step/ }).click();
  const adding = page.getByRole("dialog", { name: "Add a step" });
  await adding.getByRole("textbox").fill("outcomes");
  await adding.getByRole("button", { name: "SQL on warehouse tables" }).click();
  const step = page.getByRole("region", { name: "outcomes", exact: true });
  const code = step.getByRole("textbox", { name: "Code of outcomes" });
  await code.fill(
    "select return_outcome as outcome, count(*) as returns from lake.marts.fct_loop_returns group by 1",
  );
  await code.press("Control+Enter");
  await step.getByText(/^3 rows, ran /).waitFor({ timeout: 30_000 });

  // The editor picks what others see, then publishes it to everyone.
  const others = step.getByRole("group", { name: /others see$/ });
  await others.getByRole("button", { name: "outcome" }).click();
  await others.getByRole("button", { name: "outcome", pressed: true }).waitFor();
  await page.getByRole("button", { name: /^Publish/ }).click();
  await page.getByRole("complementary", { name: "Draft" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Settings for Which returns are refunds?" }).click();
  await page.getByRole("menuitem", { name: /Visibility/ }).click();
  const sees = page.getByRole("dialog", { name: "Who sees Which returns are refunds?" });
  await sees.getByRole("radio", { name: /^Workspace/ }).click();
  await sees.getByRole("button", { name: "Save" }).click();
  await sees.waitFor({ state: "detached" });

  // A viewer gets its rows, with the column the editor picked and without the code.
  const address = new URL(page.url()).pathname;
  await browser.signInAs("sam@acme.com");
  await browser.goto(address);
  await step.getByRole("cell", { name: "refund" }).waitFor();
  await step.getByRole("cell", { name: "[hidden]" }).first().waitFor();
  expect(await page.getByRole("textbox", { name: /^Code of/ }).count()).toBe(0);
  expect(await page.getByRole("button", { name: /^(Run|Edit|Publish)/ }).count()).toBe(0);
  expect(browser.errors).toEqual([]);
}, 150_000);
