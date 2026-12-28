// The real app, chat stream and commands on Acme. Only model replies are scripted.
import { expect, test } from "bun:test";
import { memoryStores } from "@dipper/core";
import { type BrowserSession, openBrowser } from "../test/browser.ts";

const maya = "maya@acme.com";
const dev = "dev@acme.com";

async function command({ page, origin }: BrowserSession, name: string, data: object) {
  const response = await page.request.post(`${origin}/api/commands/${name}`, {
    headers: { origin },
    data,
  });
  expect(await response.json()).toMatchObject({ ok: true });
}

async function readAs(browser: BrowserSession, email: string) {
  await browser.signInAs(email);
  await browser.goto("/inbox");
}

test("Maya answers her routine inside Inbox. Dev receives an exact request, approves it and Maya sees the receipt", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const browser = await openBrowser({
    email: maya,
    stores,
    replies: [
      { tool: "run_command", args: { command: "inbox.list", input: {} } },
      {
        tool: "run_command",
        args: {
          command: "inbox.request",
          input: {
            to: "@dev",
            commands: [{ command: "pin.add", input: { app: "weekly-sales" } }],
          },
        },
      },
      "Sent to Dev. <routine-summary>Asked Dev to follow sales.</routine-summary>",
    ],
  });
  const { page } = browser;
  await command(browser, "routine.create", {
    name: "Monday orders",
    prompt: "Ask Dev to follow weekend orders.",
    schedule: "0 9 * * 1",
  });
  const [routine] = await stores.routines.list({ owner: maya });
  if (!routine) {
    throw new Error("Missing Monday orders");
  }
  await command(browser, "routine.run", { id: routine.id });
  await command(browser, "conversation.wait", { conversation: routine.conversation });
  await browser.goto("/inbox");
  await page
    .getByRole("button", { name: /Monday orders/ })
    .first()
    .click();
  const chat = page.getByRole("region", { name: "Private conversation" });
  const question = chat.getByRole("form", { name: "The agent's questions" });
  await question.waitFor();
  expect(await question.innerText()).toContain(dev);

  expect(await question.innerText()).toContain("Pin to Home");
  expect(await question.innerText()).not.toContain("pin.add");
  await question.getByRole("button", { name: "Details" }).click();
  expect(await question.innerText()).toMatch(/pin\.add\s+input:\s+app: weekly-sales/);
  expect(await stores.inbox.list(dev)).toHaveLength(0);
  await question
    .getByRole("button", { name: /^Allow\b/ })
    .first()
    .click();
  await chat
    .getByText(/Sent to Dev/)
    .first()
    .waitFor();
  expect(await stores.homeDesks.pins.list(dev)).toHaveLength(0);
  await readAs(browser, dev);
  await page
    .getByRole("button", { name: /Pin to Home/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page.getByText("Pinned to Home.").waitFor();
  expect(await stores.homeDesks.pins.list(dev)).toMatchObject([{ id: "weekly-sales" }]);
  expect(await stores.homeDesks.pins.list(maya)).toHaveLength(0);
  await readAs(browser, maya);
  await page
    .getByRole("button", { name: /Pin to Home/ })
    .first()
    .click();
  await page.getByText("Pinned to Home.").waitFor();
  const receipt = page.getByRole("region", { name: "Request", exact: true });
  expect(await receipt.innerText()).toContain("Weekly sales");
  expect(await receipt.innerText()).not.toContain("pin.add");
  await receipt.getByRole("button", { name: "Details" }).click();
  expect(await receipt.innerText()).toMatch(/pin\.add\s+app: weekly-sales/);
  await page.getByRole("button", { name: "Discuss privately" }).click();
  const privateChat = page.getByRole("complementary", { name: "Ask Dipper" });
  await privateChat.getByText(/Only you and Dipper can see this chat/).waitFor();
  expect(await stores.inbox.list(dev)).toHaveLength(1);
  expect(browser.errors).toEqual([]);
}, 120_000);

test("two real alert checks share one chat without a model turn, then quiet and news runs reach the right places", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const browser = await openBrowser({
    email: maya,
    stores,
    replies: [
      'No change. <routine-summary quiet="true">Sales steady</routine-summary>',
      "Weekend sales rose. <routine-summary>Sales rose</routine-summary>",
    ],
  });
  const { page } = browser;
  const measure = "sales.net_revenue";
  const note = "Review the paid sales breakdown.";
  await command(browser, "routine.create", {
    name: "Positive sales",
    schedule: "50 23 * * *",
    check: {
      query: { measures: [measure] },
      preset: { measure, comparison: "above", threshold: 0 },
      channel: "inbox",
      note,
    },
  });
  const [alert] = await stores.routines.list({ owner: maya });
  if (!alert) {
    throw new Error("Expected an alert");
  }
  await command(browser, "routine.run", { id: alert.id });
  const [first] = await stores.inbox.list(maya);
  expect(first).toMatchObject({ source: "alert", unread: true });
  expect(first?.conversation).toBeDefined();
  await command(browser, "routine.run", { id: alert.id });
  const notices = await stores.inbox.get(maya, `alert-${alert.id}`);
  expect(notices?.conversation).toBe(first?.conversation);
  expect(notices?.messages).toHaveLength(2);
  await command(browser, "routine.create", {
    name: "Sales report",
    prompt: "Check sales",
    delivery: "quiet_when_unchanged",
    schedule: "30 9 * * 1",
  });
  const [, routine] = await stores.routines.list({ owner: maya });
  if (!routine) {
    throw new Error("Expected a sales routine");
  }
  const run = async (outcome: string) => {
    await command(browser, "routine.run", { id: routine.id });
    // The run looks at its turn a second after it starts.
    for (let tries = 0; tries < 100; tries++) {
      if ((await stores.routines.runs(routine.id, { limit: 1 }))[0]?.outcome === outcome) {
        return;
      }
      await Bun.sleep(100);
    }
    throw new Error(`The routine never came to ${outcome}.`);
  };
  await run("quiet");
  await browser.goto("/inbox");
  const chat = page.getByRole("region", { name: "Private conversation" });
  const notice = chat.getByText(new RegExp(note)).first();
  await notice.waitFor();
  expect(await notice.innerText()).toContain("\nThreshold:");
  await page.getByRole("link", { name: "Open alert" }).click();
  await page.waitForURL(`**/routines/${alert.id}`);
  expect(await stores.routines.runs(routine.id, { limit: 2 })).toMatchObject([
    { outcome: "quiet" },
  ]);
  expect(await stores.inbox.list(maya)).toHaveLength(1);
  await run("ran");
  await browser.goto("/inbox");
  await page
    .getByRole("button", { name: /Sales report/ })
    .first()
    .click();
  await chat
    .getByText(/Weekend sales rose/)
    .first()
    .waitFor();
  expect(await stores.inbox.list(maya)).toHaveLength(2);
  expect(browser.errors).toEqual([]);
}, 120_000);
