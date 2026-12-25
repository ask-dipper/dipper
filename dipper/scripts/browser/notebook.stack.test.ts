// Browser E2E: a developer keeps a chat answer as a notebook, sees its steps run on Acme's
// warehouse and in the sandbox, and runs them again from the page. Only the model's replies are
// scripted (concept/notebooks.md).
import { expect, test } from "bun:test";
import type { ScriptedReply } from "@dipper/agent/testing";
import { memoryStores } from "@dipper/core";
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

test("a developer keeps an answer as a notebook and runs it again from its page", async () => {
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
      run("app.create", { app, title: "How do returns end?", notebook: true }),
      described("app.edit"),
      run("app.edit", { app, ops: steps }),
      described("notebook.run"),
      run("notebook.run", { app, draft: true }),
      "It’s kept as How do returns end?",
    ],
  });
  const { page } = browser;
  await browser.goto("/");
  const panel = await openChat(page);
  await sendChat(panel, "How do returns end?");
  await panel.getByRole("button", { name: "Keep as a notebook" }).click();
  await panel.getByText("It’s kept as How do returns end?").waitFor({ timeout: 90_000 });

  await browser.goto(`/apps/${app}`);
  const step = (name: string) => page.getByRole("region", { name, exact: true });
  for (const name of ["returns_by_week", "by_outcome", "typical_wait"]) {
    await step(name)
      .getByText(/^\d+ rows?, ran /)
      .waitFor({ timeout: 30_000 });
  }
  await step("typical_wait").getByRole("cell", { name: "refund" }).waitFor();
  expect(await page.getByRole("button", { name: /^Publish/ }).count()).toBe(0);

  const edited = await page.request.post(`${browser.origin}/api/commands/app.edit`, {
    headers: { origin: browser.origin },
    data: {
      app,
      ops: [
        {
          op: "dataset.update",
          name: "by_outcome",
          set: { sql: "select outcome, max(weeks) as weeks from returns_by_week group by 1" },
        },
        { op: "component.update", id: "outcomes", set: { y: ["weeks"] } },
      ],
    },
  });
  expect(await edited.json()).toMatchObject({ ok: true });
  await browser.goto(`/apps/${app}`);
  await step("by_outcome")
    .getByText(/Changed since\.$/)
    .waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Run by_outcome" }).click();
  await step("by_outcome")
    .getByText(/^\d+ rows?, ran [^.]*$/)
    .waitFor({ timeout: 30_000 });
  expect(browser.errors).toEqual([]);
}, 180_000);
