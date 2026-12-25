// The real app, chat stream and commands on Acme. Only model replies are scripted.
import { expect, test } from "bun:test";
import { memoryStores } from "@dipper/core";
import { type BrowserSession, openBrowser, openChat } from "../test/browser.ts";

const maya = "maya@acme.com";
const dev = "dev@acme.com";

async function command({ page, origin }: BrowserSession, name: string, data: object) {
  const response = await page.request.post(`${origin}/api/commands/${name}`, {
    headers: { origin },
    data,
  });
  expect(await response.json()).toMatchObject({ ok: true });
}

// Leave the old person's page before replacing cookies so its polls cannot run signed out.
async function readAs(browser: BrowserSession, email: string) {
  await browser.page.goto("about:blank");
  await browser.signInAs(email);
  await browser.goto("/inbox");
}

test("Maya answers her routine inside Inbox. Dev receives an exact request, approves it and Maya sees the receipt", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const text = "Please follow weekend orders.";
  const subject = "Missing orders";
  const browser = await openBrowser({
    email: maya,
    stores,
    replies: [
      { tool: "run_command", args: { command: "inbox.people", input: {} } },
      {
        tool: "run_command",
        args: {
          command: "inbox.send",
          input: {
            to: ["@dev"],
            text,
            subject,
            request: {
              to: "@dev",
              commands: [{ command: "pin.add", input: { app: "weekly-sales" } }],
            },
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
  expect(await question.innerText()).toContain(text);
  expect(await question.innerText()).toContain("Pin to Home");
  expect(await question.innerText()).toContain('pin.add {"app":"weekly-sales"}');
  expect(await stores.inbox.list(dev)).toHaveLength(0);
  await question
    .getByRole("radio", { name: /^Allow\b/ })
    .first()
    .click();
  await chat
    .getByText(/Sent to Dev/)
    .first()
    .waitFor();
  expect(await stores.homeDesks.pins.list(dev)).toHaveLength(0);
  await readAs(browser, dev);
  await page
    .getByRole("button", { name: /Missing orders/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page.getByText("Pinned to Home.").waitFor();
  expect(await stores.homeDesks.pins.list(dev)).toMatchObject([{ id: "weekly-sales" }]);
  expect(await stores.homeDesks.pins.list(maya)).toHaveLength(0);
  await readAs(browser, maya);
  await page
    .getByRole("button", { name: /Missing orders/ })
    .first()
    .click();
  await page.getByText("Pinned to Home.").waitFor();
  const receipt = page.getByRole("region", { name: "Request", exact: true });
  expect(await receipt.innerText()).toContain("Weekly sales");
  expect(await receipt.innerText()).not.toContain("pin.add");
  await receipt.getByText("Exact command").click();
  expect(await receipt.innerText()).toContain('pin.add {"app":"weekly-sales"}');
  await page.getByRole("button", { name: "Discuss privately" }).click();
  const privateChat = page.getByRole("complementary", { name: "Ask Dipper" });
  await privateChat.getByText(/Only you and Dipper can see this chat/).waitFor();
  expect(await stores.inbox.list(dev)).toHaveLength(1);
  expect(browser.errors).toEqual([]);
}, 120_000);

test("the small-screen composer keeps navigation and Send reachable with a long attachment", async () => {
  const browser = await openBrowser({ email: maya });
  const { page, errors } = browser;
  await page.setViewportSize({ width: 320, height: 568 });
  await browser.goto("/inbox/new");
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  await button("Attach file").waitFor();
  const apps = await page
    .getByRole("link", { name: "Apps", exact: true, includeHidden: true })
    .first()
    .boundingBox();
  const search = await button(/Search apps and metrics/).boundingBox();
  if (!apps || !search) {
    throw new Error("Missing navigation");
  }
  expect(search.x).toBeGreaterThanOrEqual(apps.x + apps.width);
  const picking = page.waitForEvent("filechooser");
  await button("Attach file").click();
  await (
    await picking
  ).setFiles({
    name: "Orders-2026-Q3-2026-08-31-household-goods-bestsellers-report.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Sample"),
  });
  await button("Remove attachment").waitFor();
  for (const name of ["Remove attachment", "Send"]) {
    const rect = await button(name).boundingBox();
    if (!rect) {
      throw new Error("Missing attachment controls");
    }
    expect(rect.x + rect.width).toBeLessThanOrEqual(320);
  }
  expect(errors).toEqual([]);
}, 120_000);

test("a group asks @Dipper for restricted costs and common revenue, then Sam opens the same answer", async () => {
  const plan = (measure: string) => ({
    tool: "answer",
    args: { reply: { kind: "query", query: { measures: [measure] } } },
  });
  const browser = await openBrowser({
    email: maya,
    stores: memoryStores((error) => {
      throw error;
    }),
    replies: [
      plan("margins.cost_of_goods_sold"),
      plan("sales.net_revenue"),
      {
        tool: "answer",
        args: {
          reply: {
            kind: "chart",
            measure: "sales.net_revenue",
            from: "2026-12-12",
            to: "2026-12-20",
            granularity: "day",
          },
        },
      },
    ],
  });
  const { page, errors } = browser;
  await browser.goto("/inbox/new");
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.waitFor();
  expect(await field.evaluate((node) => node === document.activeElement)).toBe(true);
  const recipients = page.getByRole("combobox", { name: "To", exact: true });
  await recipients.fill("dev");
  await page.getByRole("option", { name: /dev@acme.com/ }).click();
  await recipients.fill("@sam");
  await recipients.press("Enter");
  await page.getByRole("button", { name: "Remove @sam" }).waitFor();
  await page.getByLabel("Subject").fill("Monthly sales");
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("@Dipper show the total cost of goods sold.");
  const send = page.getByRole("button", { name: "Send", exact: true });
  await send.click();
  const withheld = page.getByText(/only share data everyone in this thread can see/).first();
  await withheld.waitFor();
  await page.getByRole("textbox", { name: "Reply" }).fill("@Dipper show net revenue instead.");
  await send.click();
  const publicAnswer = page.getByText(/Revenue:.*[0-9]/i).first();
  await publicAnswer.waitFor();
  const revenue = await publicAnswer.innerText();
  expect(revenue).toMatch(/Net revenue: \$[\d,]+/i);
  await page
    .getByRole("textbox", { name: "Reply" })
    .fill("@Dipper chart net revenue in December from the 12th through the 20th.");
  await send.click();
  const chart = page.locator("article figure");
  await chart
    .locator("figcaption")
    .getByText(/revenue/i)
    .first()
    .waitFor();
  await readAs(browser, "sam@acme.com");
  await page
    .getByRole("button", { name: /Monthly sales/ })
    .first()
    .click();
  await withheld.waitFor();
  expect(await publicAnswer.innerText()).toBe(revenue);
  await chart.getByText(/With your access/).waitFor();
  await chart.getByText("Dec 12", { exact: true }).first().waitFor();
  expect(await chart.locator("figcaption").innerText()).toContain("Dec 12, 2026 – Dec 20, 2026");
  expect(await page.locator("body").innerText()).not.toContain("margins.cost_of_goods_sold");
  expect(errors).toEqual([]);
}, 120_000);

test("a reply stays with the original thread and refreshes before sharing a draft or deleting newer messages", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const writer = await openBrowser({ email: maya, stores });
  const other = await openBrowser({ email: dev, stores });
  await command(writer, "inbox.send", {
    to: ["@dev"],
    subject: "Order audit",
    text: "Can you double check yesterday?",
  });
  const [thread] = await stores.inbox.list(maya);
  if (!thread) {
    throw new Error("Missing order audit");
  }
  const { id, version } = thread;
  const { page } = writer;
  await page.setViewportSize({ width: 1300, height: 740 });
  // No ID on this route. A new top row must not replace the automatic selection.
  await writer.goto("/inbox");
  const reply = page.getByRole("textbox", { name: "Reply" });
  const draft = "Please read the attached figures.";
  await reply.fill(draft);
  await page.locator('input[type="file"]').setInputFiles({
    name: "figures.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("day,count\nSat,42"),
  });
  await page.getByRole("button", { name: "Remove attachment" }).waitFor();
  await command(other, "inbox.add", { id, version, people: ["@sam"], confirmHistory: true });
  await command(other, "inbox.send", { to: ["@maya"], subject: "Other work", text: "Separate." });
  const send = page.getByRole("button", { name: "Send", exact: true });
  await send.click();
  const include = page.getByRole("button", { name: "Include new recipients" });
  await include.waitFor();
  await page
    .getByRole("button", { name: /Other work/ })
    .first()
    .waitFor();
  expect(await reply.inputValue()).toBe(draft);
  expect(await send.isDisabled()).toBe(true);
  expect(await stores.inbox.get(maya, id)).toMatchObject({ version: version + 1 });
  await include.click();
  await send.click();
  await page.locator("article").getByText(draft).waitFor();
  expect((await stores.inbox.get("sam@acme.com", id))?.messages.at(-1)?.attachments).toMatchObject([
    { name: "figures.csv" },
  ]);
  await page.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: "Delete for everyone" }).click();
  const remove = page.getByRole("button", { name: "Delete for everyone" });
  await remove.waitFor();
  await command(other, "inbox.send", { id, to: ["@maya", "@sam"], text: "Please keep the notes." });
  await remove.click();
  await page.getByRole("button", { name: "Review thread" }).click();
  await page.locator("article").getByText("Please keep the notes.").waitFor();
  expect(await page.locator("body").innerText()).not.toContain("inbox.get");
  expect(await stores.inbox.get(dev, id)).toBeDefined();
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
  await command(browser, "alert.create", {
    name: "Positive sales",
    note,
    query: { measures: [measure] },
    preset: { measure, comparison: "above", threshold: 0 },
    schedule: "50 23 * * *",
    channel: "inbox",
  });
  const [alert] = await stores.alerts.list(maya);
  if (!alert) {
    throw new Error("Expected an alert");
  }
  await command(browser, "alert.run", { id: alert.id });
  const [first] = await stores.inbox.list(maya);
  expect(first).toMatchObject({ source: "alert", unread: true });
  expect(first?.conversation).toBeDefined();
  await command(browser, "alert.run", { id: alert.id });
  const notices = await stores.inbox.get(maya, `alert-${alert.id}`);
  expect(notices?.conversation).toBe(first?.conversation);
  expect(notices?.messages).toHaveLength(2);
  await command(browser, "routine.create", {
    name: "Sales report",
    prompt: "Check sales",
    delivery: "quiet_when_unchanged",
    schedule: "30 9 * * 1",
  });
  const [routine] = await stores.routines.list({ owner: maya });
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
  await page.waitForURL(`**/alerts/${alert.id}`);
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

test("a coworker mention in ordinary chat is styled and stays private", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const reply = "It's still a private chat.";
  const browser = await openBrowser({ email: maya, stores, replies: [reply] });
  const { page } = browser;
  await browser.goto("/");
  const chat = await openChat(page);
  await chat.getByRole("textbox").first().click();
  await page.keyboard.type("Can I discuss this with @dev");
  await page
    .getByRole("option")
    .filter({ hasText: "Coworker" })
    .filter({ hasText: /dev/ })
    .first()
    .click();
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await chat.getByText(reply).waitFor();
  expect(await chat.locator('[data-mention="person:dev"]').first().textContent()).toContain("@dev");
  expect(await stores.inbox.list(dev)).toHaveLength(0);
  expect(browser.errors).toEqual([]);
}, 120_000);

test("only the chosen sender starts a run, which links back and asks even for a granted write", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const pin = { command: "pin.add", input: { app: "weekly-sales" } };
  const browser = await openBrowser({
    email: maya,
    stores,
    replies: [
      { tool: "run_command", args: { command: "command.describe", input: { name: pin.command } } },
      { tool: "run_command", args: pin },
      "Pinned. <routine-summary>Follow weekly sales</routine-summary>",
    ],
  });
  const { page, errors } = browser;
  await command(browser, "routine.create", {
    name: "Watch weekend orders",
    prompt: "Check the weekend and pin the app.",
    senders: ["@sam"],
  });
  const [routine] = await stores.routines.list({ owner: maya });
  if (!routine) {
    throw new Error("Missing weekend routine");
  }
  await command(browser, "routine.grant.add", { id: routine.id, ...pin });
  const other = await openBrowser({ email: dev, stores });
  await command(other, "inbox.send", { to: ["@maya"], text: "Should not trigger" });
  await command(browser, "schedule.run", { pass: "routines" });
  expect(await stores.routines.runs(routine.id, { limit: 10 })).toHaveLength(0);
  const sam = "sam@acme.com";
  const sender = await openBrowser({ email: sam, stores });
  await command(sender, "inbox.send", {
    to: ["@maya"],
    subject: "Saturday orders",
    text: "Please check the results.",
  });
  const [source] = await stores.inbox.list(sam);
  const message = source && (await stores.inbox.get(sam, source.id))?.messages[0];
  if (!source || !message) {
    throw new Error("Missing source message");
  }
  await command(browser, "schedule.run", { pass: "routines" });
  await command(browser, "conversation.wait", { conversation: routine.conversation });
  await browser.goto(`/inbox/routine-${routine.id}`);
  const chat = page.getByRole("region", { name: "Private conversation" });
  const form = chat.getByRole("form", { name: "The agent's questions" });
  await form.waitFor();
  expect(await stores.homeDesks.pins.list(maya)).toHaveLength(0);
  expect(await form.innerText()).not.toContain("Allow always");
  await form
    .getByRole("radio", { name: /^Allow\b/ })
    .first()
    .click();
  await chat
    .getByText(/Pinned\./)
    .first()
    .waitFor();
  expect(await stores.homeDesks.pins.list(maya)).toMatchObject([{ id: pin.input.app }]);
  expect(await stores.routines.runs(routine.id, { limit: 10 })).toHaveLength(1);
  await chat.locator(`a[href="/inbox/${source.id}#${message.id}"]`).first().click();
  await page.locator(`article[id="${message.id}"]`).waitFor();
  expect(await page.getByRole("textbox", { name: "Reply" }).count()).toBe(1);
  expect(errors).toEqual([]);
}, 120_000);

test("typing @dev, pasting links and choosing a chart sends one request that Dev can take personally", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const browser = await openBrowser({ email: maya, stores });
  const { page, errors } = browser;
  await browser.goto("/inbox/new");
  const recipients = page.getByRole("combobox", { name: "To", exact: true });
  await recipients.fill("dev");
  await page.getByRole("option", { name: /dev@acme.com/ }).click();
  await page.getByLabel("Subject").fill("Check sales");
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  const before = await field.boundingBox();
  await field.fill("@net rev");
  await page
    .getByRole("option", { name: /Net revenue/i })
    .first()
    .waitFor();
  expect((await field.boundingBox())?.y).toBe(before?.y);
  await field.press("Enter");
  await page.getByRole("button", { name: "Edit Net revenue chart" }).click();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await field.fill("See https://example.test/@sam and /apps/weekly-sales. @de");
  await page.getByRole("option", { name: /@dev/ }).waitFor();
  await field.press("Tab");
  await field.pressSequentially("can you look into this?");
  await page.getByText("Request for @dev").waitFor();
  expect(await stores.inbox.list(dev)).toHaveLength(0);
  await field.press("Enter");
  await page.getByRole("link", { name: "https://example.test/@sam" }).waitFor();
  expect(await page.getByRole("link", { name: "/apps/weekly-sales" }).getAttribute("href")).toBe(
    "/apps/weekly-sales",
  );
  await page.locator("article figure").waitFor();
  const [row] = await stores.inbox.list(dev);
  expect(row?.needsAnswer).toBe(true);
  expect(await stores.inbox.list("sam@acme.com")).toHaveLength(0);
  await readAs(browser, dev);
  await page
    .getByRole("button", { name: /Check sales/ })
    .first()
    .click();
  await page.getByRole("button", { name: "I’ll take it" }).click();
  await page.getByText("Taken by you").waitFor();
  expect((await stores.inbox.list(dev))[0]?.needsAnswer).toBe(false);
  await readAs(browser, maya);
  await page
    .getByRole("button", { name: /Check sales/ })
    .first()
    .click();
  await page.getByText("Taken by @dev").waitFor();
  expect(errors).toEqual([]);
}, 120_000);

test("choosing Dipper opens the recipient’s private investigation at the original request", async () => {
  const secretReply = "Only Dev sees this answer.";
  const stores = memoryStores((error) => {
    throw error;
  });
  const browser = await openBrowser({ email: maya, stores, replies: [secretReply] });
  const text = "@dev can you look into this?";
  await command(browser, "inbox.send", {
    to: [dev],
    subject: "Follow up",
    text,
    request: { to: dev, investigation: text },
  });
  const [row] = await stores.inbox.list(dev);
  if (!row) {
    throw new Error("Missing request");
  }
  const first = (await stores.inbox.get(dev, row.id))?.messages[0];
  if (!first) {
    throw new Error("Missing first message");
  }
  await readAs(browser, dev);
  const { page, errors } = browser;
  await page
    .getByRole("button", { name: /Follow up/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Ask Dipper privately" }).click();
  const panel = page.getByRole("complementary", { name: "Ask Dipper" });
  await panel.getByText(secretReply).waitFor();
  expect(await panel.innerText()).toContain("original thread");
  expect(await panel.innerText()).not.toContain("inbox.get");
  await page.getByText("You asked Dipper privately").waitFor();
  expect(await page.getByRole("button", { name: "Open private chat" }).count()).toBe(1);
  expect(await panel.getByRole("link", { name: "View in Inbox" }).getAttribute("href")).toBe(
    `/inbox/${row.id}#${first.id}`,
  );
  await readAs(browser, maya);
  await page
    .getByRole("button", { name: /Follow up/ })
    .first()
    .click();
  await page.getByText("@dev asked Dipper privately").waitFor();
  expect(await page.getByText(secretReply).count()).toBe(0);
  expect(await page.getByRole("button", { name: "Open private chat" }).count()).toBe(0);
  expect(errors).toEqual([]);
}, 120_000);
