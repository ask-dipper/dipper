// The hosted UI and command API in a real browser, with a synthetic Pi and no paid model.
import { expect, test, onTestFinished } from "bun:test";
import { chromium, type Page } from "playwright";
import { scriptedSupport } from "@dipper/agent/testing";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeCube, toolEnv } from "@dipper/core";
import { closeServers, fakeSignIn, startTestServer } from "@dipper/server/testing";
import { supportSession } from "./window.ts";
import { extensionFiles } from "./extension.ts";

const email = "support@dipper.dev";

async function acme(config?: Parameters<typeof startTestServer>[1]) {
  const account = (headers: { cookie?: string | undefined }) =>
    headers.cookie?.includes("fixture=acme") === true;
  const signIn = fakeSignIn({
    methods: ["email"],
    emailOf: async (headers) => Promise.resolve(account(headers) ? email : undefined),
    profileOf: async (headers) => Promise.resolve(account(headers) ? { email } : undefined),
  });
  const { server, origin } = await startTestServer({ signIn, dev: true }, config);
  onTestFinished(closeServers);
  const paths: string[] = [];
  server.prependListener("request", (request) => {
    if (request.url?.startsWith("/api/") === true) {
      paths.push(request.url);
    }
  });
  const browser = await chromium.launch({ env: toolEnv("chromium") });
  onTestFinished(async () => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.addCookies([{ name: "fixture", value: "acme", url: origin, httpOnly: true }]);
  const page = await context.newPage();
  return { page, origin, paths, context };
}

// CI's Chromium headless shell has no extension system. Exercise both actual
// content scripts, replacing only Chrome's private port with a test binding.
async function deliver(page: Page, message: object): Promise<void> {
  try {
    await page.evaluate(
      (payload) => window.dispatchEvent(new CustomEvent("acme", { detail: payload })),
      message,
    );
  } catch (error) {
    // Just like a Chrome port, a document stops receiving packets at navigation.
    if (!(
      error instanceof Error &&
      /Execution context was destroyed|Target page, context or browser has been closed/.test(
        error.message,
      )
    )) {
      throw error;
    }
  }
}

async function attachChat(
  page: Page,
  target: Parameters<typeof supportSession>[0],
  open: Parameters<typeof supportSession>[1],
  dialogs: Parameters<typeof supportSession>[2],
  discovery?: Parameters<typeof supportSession>[4],
) {
  const { origin } = target;
  const session = await supportSession(
    target,
    open,
    dialogs,
    (message) => {
      if ("type" in message && message.type === "end") {
        void page.close();
      } else if (!page.isClosed()) {
        void deliver(page, message);
      }
    },
    discovery,
  );
  // A document reload disconnects the port. An in-app history.pushState doesn't.
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      session.receive({ type: "pause" });
    }
  });
  const files = extensionFiles(origin, "fixture", "dev.dipper.test");
  await page.exposeBinding("toPi", async (_source, message: unknown) => {
    if (
      typeof message === "object" &&
      message !== null &&
      "type" in message &&
      message.type === "end"
    ) {
      await page.close();
      return;
    }
    session.receive(message);
  });
  await page.addInitScript({
    content: `(()=>{
    const chrome={runtime:{connect:()=>({
      postMessage:toPi,
      onDisconnect:{addListener:()=>{}},
      onMessage:{addListener:fn=>window.addEventListener("acme",event=>fn(event.detail))}
    })}};
    ${files["relay.js"]}
    ${files["page.js"]}
    void toPi({type:"connect"});
  })()`,
  });
  return session.close;
}

async function ask(page: Page) {
  const editor = page.locator('[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.insertText("What commands can I use?");
  await page.keyboard.press("Enter");
  await page.getByText("From this Mac.", { exact: false }).first().waitFor();
}

test("Discover tries a question through the signed-in workspace after the Mac approves it", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-pi-discover-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  const fake = await startFakeCube();
  onTestFinished(() => {
    fake.close();
  });
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", shortTitle: "Orders" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  const { page, origin, paths } = await acme({
    cube: fake.cube,
    dataDir,
    repoDir: "fixtures/client",
    webUrl: "http://127.0.0.1:0",
  });
  const approvals: string[] = [];
  const close = await attachChat(
    page,
    { email, origin },
    scriptedSupport(["I checked this week once."]),
    {
      approve: async (preview) => {
        approvals.push(preview);
        return Promise.resolve(true);
      },
      approveDraft: async () => Promise.resolve(false),
    },
  );
  onTestFinished(close);
  await page.goto(`${origin}/discover#dipper-pi`);
  const question = "How many orders did we receive last week compared with the week before?";
  await page
    .getByRole("button", { name: "Questions", exact: true })
    .first()
    .click({ timeout: 10000 });
  await page.getByText(question, { exact: true }).first().click({ timeout: 5000 });
  await page
    .getByRole("dialog")
    .last()
    .getByRole("button", { name: "Ask in chat" })
    .click({ timeout: 5000 });
  await page.getByText("I checked this week once.").first().waitFor({ timeout: 10000 });
  expect(approvals).toHaveLength(1);
  expect(approvals[0]).toContain(question);
  expect(approvals[0]).toContain("question:orders");
  expect(paths).toContain("/api/support/question.ask");
  expect(paths.filter((path) => path.startsWith("/api/chat"))).toEqual([]);
}, 60_000);

test("Ask switches the theme from a starter and opens the tagged app in the same Pi chat", async () => {
  const { page, origin, paths } = await acme();
  const approvals: string[] = [];
  const close = await attachChat(
    page,
    { email, origin },
    scriptedSupport([
      { tool: "run_command", args: { command: "view.set", input: { mode: "light" } } },
      "Switched to light mode.",
      {
        tool: "run_command",
        args: { command: "view.open", input: { page: "app", app: "weekly-sales" } },
      },
      "Opened the app.",
    ]),
    {
      approve: async (preview) => {
        approvals.push(preview);
        return Promise.resolve(true);
      },
      approveDraft: async () => Promise.resolve(false),
    },
  );
  onTestFinished(close);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${origin}/#dipper-pi`);
  const panel = page.getByRole("complementary", { name: "Ask Dipper" });
  await page.locator('button[aria-keyshortcuts="Meta+J Control+J"]').click({ timeout: 10000 });
  await panel.getByRole("button", { name: "Switch to light mode" }).click({ timeout: 5000 });
  await panel.getByText("Switched to light mode.").waitFor({ timeout: 5000 });
  expect(await page.locator("html").evaluate((el) => el.classList.contains("dark"))).toBe(false);
  const editor = panel.locator('[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.insertText("ok open @Weekly sales");
  await panel
    .getByRole("option", { name: /Weekly sales/i })
    .first()
    .click({ timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForURL(`${origin}/apps/weekly-sales`, { timeout: 5000 });
  await panel.getByText("Opened the app.").waitFor({ timeout: 5000 });
  expect(paths).toContain("/api/support/view.set");
  expect(paths).toContain("/api/support/view.open");
  expect(approvals).toHaveLength(1);
  expect(paths.filter((path) => path.startsWith("/api/chat"))).toEqual([]);
}, 60_000);

test("the same chat accepts Enter and Send, but a web page cannot initiate follow-ups", async () => {
  const { page, origin, paths } = await acme();
  const approved: string[] = [];
  const close = await attachChat(
    page,
    { email, origin },
    scriptedSupport(["From this Mac.", "Keyboard follow-up.", "Button follow-up."]),
    {
      approve: async (preview) => {
        approved.push(preview);
        return Promise.resolve(true);
      },
      approveDraft: async () => Promise.resolve(false),
    },
  );
  onTestFinished(close);
  await page.goto(`${origin}/#dipper-pi`);
  await ask(page);
  const panel = page.getByRole("complementary", { name: "Ask Dipper" });
  const editor = panel.locator('[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.insertText("What about orders?");
  await page.keyboard.press("Enter");
  await page.getByText("Keyboard follow-up.", { exact: false }).first().waitFor({ timeout: 5000 });
  await page.reload();
  await page.getByText("What commands can I use?", { exact: false }).first().click();
  await page.getByText("Keyboard follow-up.", { exact: false }).first().waitFor({ timeout: 5000 });
  expect(
    await page.evaluate(async () => {
      const id = document.querySelector("[data-dipper-chat]")?.getAttribute("data-dipper-chat");
      if (id === undefined || id === null) {
        throw new Error("No active chat");
      }
      const response = await window.fetch(`/api/chat/conversations/${id}/messages`, {
        method: "POST",
        body: JSON.stringify({ text: "Unattended", typed: "Unattended", requestId: "forged" }),
      });
      const value: unknown = await response.json();
      return value;
    }),
  ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  await editor.click();
  await page.keyboard.insertText("And which");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("worked?");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Button follow-up.", { exact: false }).first().waitFor({ timeout: 5000 });
  expect(approved).toHaveLength(1);
  expect(paths.filter((path) => path.startsWith("/api/chat"))).toEqual([]);
}, 60_000);

test("Ask stays in the original tab, uses a workspace command with the session, and ends on sign-out", async () => {
  const { page, origin, paths, context } = await acme();
  const approved: string[] = [];
  const ranked: unknown[] = [];
  const close = await attachChat(
    page,
    { email, origin },
    scriptedSupport([
      { tool: "run_command", args: { command: "command.describe", input: { name: "query.run" } } },
      { tool: "run_command", args: { command: "token.create" } },
      "From this Mac.",
    ]),
    {
      approve: async (text, jev) => {
        if (jev === true) {
          approved.push(text);
        }
        return Promise.resolve(true);
      },
      approveDraft: async () => Promise.resolve(false),
    },
    async ({ state, questions }) => {
      ranked.push(state);
      const probabilities = Object.fromEntries(
        Object.entries(questions).map(([key, item]) => [
          key,
          item.instructions.includes(" app.list:") ? 0.98 : 0,
        ]),
      );
      return Promise.resolve({ ok: true, probabilities });
    },
  );
  onTestFinished(close);
  await page.goto(`${origin}/#dipper-pi`);
  await ask(page);
  expect(approved).toHaveLength(1);
  expect(approved[0]).toContain("What commands can I use?");
  expect(ranked).toEqual(["What commands can I use?"]);
  const activity = page.getByRole("button", { name: /View activity/ });
  expect(await activity.innerText()).not.toMatch(/preload|Jev|TypeSafe/i);
  await activity.click();
  const discovery = page.getByRole("listitem").filter({ hasText: "Preloaded 1 command" });
  await discovery.waitFor({ timeout: 5000 });
  expect(await discovery.innerText()).toContain("app.list");
  expect(paths.filter((path) => path === "/api/support/command.describe")).toHaveLength(2);
  expect(paths).not.toContain("/api/support/token.create");
  await page.reload();
  await page.getByText("What commands can I use?", { exact: false }).first().click();
  await activity.click();
  await discovery.waitFor({ timeout: 5000 });
  expect(await discovery.count()).toBe(1);
  expect(
    await page.evaluate(async () => {
      const response = await window.fetch("/api/chat/unsupported");
      const value: unknown = await response.json();
      return value;
    }),
  ).toMatchObject({ ok: false });
  const closed = page.waitForEvent("close");
  await context.clearCookies();
  await page.evaluate(async () => window.fetch("/api/chat")).catch(() => undefined);
  await closed;
  expect(paths.filter((path) => path.startsWith("/api/chat"))).toEqual([]);
}, 60_000);

test("signing out closes the developer session without waiting for another question", async () => {
  const { page, origin, paths } = await acme();
  const close = await attachChat(page, { email, origin }, scriptedSupport([]), {
    approve: async () => Promise.resolve(false),
    approveDraft: async () => Promise.resolve(false),
  });
  onTestFinished(close);
  await page.route(new URL("/api/auth/sign-out", origin).href, async (route) =>
    route.fulfill({ json: { success: true } }),
  );
  await page.goto(`${origin}/#dipper-pi`);
  await page.locator('[contenteditable="true"]').first().waitFor();
  const closed = page.waitForEvent("close", { timeout: 2500 });
  await page.evaluate(async () => window.fetch("/api/auth/sign-out", { method: "POST" }));
  await closed;
  expect(page.isClosed()).toBe(true);
  expect(paths.filter((path) => path.startsWith("/api/chat"))).toEqual([]);
}, 60_000);

test("the actual Ask card runs the displayed change once and a page cannot answer it", async () => {
  const { page, origin, paths } = await acme();
  const close = await attachChat(
    page,
    { email, origin },
    scriptedSupport([
      { tool: "run_command", args: { command: "command.describe", input: { name: "pin.add" } } },
      { tool: "run_command", args: { command: "pin.add", input: { app: "weekly-sales" } } },
      "Pinned it.",
    ]),
    {
      approve: async () => Promise.resolve(true),
      approveDraft: async () => Promise.resolve(false),
    },
  );
  onTestFinished(close);
  await page.goto(`${origin}/#dipper-pi`);
  const editor = page.locator('[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.insertText("Pin Weekly sales");
  await page.keyboard.press("Enter");
  const form = page.getByRole("form", { name: "The agent's questions" });
  await form.getByText("Pin Weekly sales?", { exact: true }).waitFor({ timeout: 5000 });
  const unsolicited = await form.evaluate(async (element) => {
    const id = element.closest("[data-dipper-chat]")?.getAttribute("data-dipper-chat");
    const questionsId = element.getAttribute("data-dipper-questions");
    if (typeof id !== "string" || questionsId === null) {
      throw new Error("Missing conversation or card");
    }
    const response = await window.fetch(`/api/chat/conversations/${id}/answers`, {
      method: "POST",
      body: JSON.stringify({ questionsId, answers: [{ question: 0, picked: ["Allow"] }] }),
    });
    const body: unknown = await response.json();
    return body;
  });
  expect(unsolicited).toMatchObject({ ok: false });
  expect(paths).not.toContain("/api/support/pin.add");
  await form.getByRole("radio", { name: /^Allow/ }).click();
  await page.getByText("Pinned it.", { exact: false }).first().waitFor({ timeout: 5000 });
  const pins = await page.evaluate(async () => {
    const response = await window.fetch("/api/commands/pin.list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const body: unknown = await response.json();
    return body;
  });
  expect(pins).toMatchObject({ ok: true, result: [{ id: "weekly-sales" }] });
  expect(paths.filter((path) => path.startsWith("/api/chat"))).toEqual([]);
}, 60_000);

test("an image-only follow-up stays visible after the Pi tab reloads and never hits hosted chat", async () => {
  const { page, origin, paths } = await acme();
  const close = await attachChat(
    page,
    { email, origin },
    scriptedSupport(["From this Mac.", "I saw the image."]),
    {
      approve: async () => Promise.resolve(true),
      approveDraft: async () => Promise.resolve(false),
    },
  );
  onTestFinished(close);
  await page.goto(`${origin}/#dipper-pi`);
  await ask(page);
  const panel = page.getByRole("complementary", { name: "Ask Dipper" });
  const pixel =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await panel.getByLabel("Files to attach").setInputFiles({
    name: "pixel.png",
    mimeType: "image/png",
    buffer: Buffer.from(pixel, "base64"),
  });
  await panel.getByRole("list", { name: "Images to send" }).waitFor({ timeout: 5000 });
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await panel.getByText("I saw the image.", { exact: false }).first().waitFor({ timeout: 5000 });
  await page.reload();
  await page.getByText("What commands can I use?", { exact: false }).first().click();
  const photo = panel.getByRole("img", { name: "Image 1" });
  await photo.waitFor({ timeout: 5000 });
  await page.waitForFunction(
    () => document.querySelector<HTMLImageElement>('[alt="Image 1"]')?.naturalWidth === 1,
    undefined,
    { timeout: 5000 },
  );
  expect(paths.filter((path) => path.startsWith("/api/chat"))).toEqual([]);
}, 60_000);
