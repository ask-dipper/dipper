// The real app, chat stream and commands on Acme. Only model replies are scripted.
import { expect, test } from "bun:test";
import { type BrowserSession, openBrowser, testStores } from "../test/browser.ts";

const maya = "maya@acme.com";

async function command({ page, origin }: BrowserSession, name: string, data: object) {
  const response = await page.request.post(`${origin}/api/commands/${name}`, {
    headers: { origin },
    data,
  });
  expect(await response.json()).toMatchObject({ ok: true });
}

test("two real alert checks share one chat without a model turn, then quiet and news runs reach the right places", async () => {
  const stores = testStores();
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
