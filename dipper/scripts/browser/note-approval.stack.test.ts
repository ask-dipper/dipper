// Real chat layout and scroll following in Chromium, with scripted preview outcomes.
import { rm } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { scriptedAgent } from "@dipper/agent/testing";
import { fixtureRepo } from "@dipper/core";
import { startTestServer } from "@dipper/server/testing";
import { expect, onTestFinished, test } from "bun:test";
import { openChat, openTestPage } from "../test/browser.ts";
import { tempFolder } from "../test/temp-folder.ts";

const email = "maya@acme.com";
async function chat(delay: number) {
  const repoDir = await fixtureRepo();
  onTestFinished(async () => rm(repoDir, { recursive: true, force: true }));
  const agent = await scriptedAgent({
    repoDir,
    dataDir: await tempFolder(),
    apiUrl: "http://127.0.0.1:1",
    replies: ["A long conversation.\n\n".repeat(80)],
  });
  const { id } = await agent.create(email);
  await agent.send(email, id, { text: "Publish a note." });
  await agent.idle(email, id);
  let checks = 0;
  const options = [{ label: "Don't allow", description: "" }];
  const base = {
    header: "Permission",
    question: "Publish this note?",
    effect: "Checking the note…",
    options,
  };
  const { origin } = await startTestServer({
    agent: {
      ...agent,
      get: async (viewer, key, preview) => {
        const detail = await agent.get(viewer, key, false);
        if (!detail) {
          return undefined;
        }
        const card = { id: "note", kind: "write" as const };
        if (preview !== card.id) {
          return {
            ...detail,
            questions: [{ ...card, questions: [{ ...base, checkingNote: true }] }],
          };
        }
        checks += 1;
        await wait(delay);
        const question =
          checks === 1
            ? { ...base, effect: "Check failed.", retryNote: true }
            : {
                ...base,
                effect: "Publish",
                notePreview: "The note.",
                options: [{ label: "Allow", description: "" }, ...options],
              };
        return { ...detail, questions: [{ ...card, questions: [question] }] };
      },
    },
  });
  const page = await openTestPage();
  const answers: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/answers")) {
      answers.push(request.postData() ?? "");
    }
  });
  await page.goto(`${origin}/?as=${email}`);
  const panel = await openChat(page);
  await panel.getByRole("button", { name: /^Recent/i }).click();
  await page
    .getByRole("navigation", { name: "Your conversations" })
    .getByRole("button", { name: /^Publish a note/u })
    .click();
  return { page, answers, form: panel.getByRole("form", { name: "The agent's questions" }) };
}

for (const [delay, gap] of [
  [20, 150],
  [80, 300],
] as const) {
  test(`a double press ${String(gap)} ms apart on Try again never publishes a note`, async () => {
    const { page, form, answers } = await chat(delay);
    const retry = form.getByRole("button", { name: "Try again" });
    await retry.waitFor({ timeout: 10000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const scroller = form.locator("xpath=ancestor::div[contains(@class,'overflow-y-auto')][1]");
    expect(
      await scroller.evaluate((box) => {
        box.scrollTop = box.scrollHeight;
        return box.scrollTop;
      }),
    ).toBeGreaterThan(0);
    // Press near the left edge, aligned with Allow, not at the button centre.
    const { x, y } = await retry.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return { x: rect.left + 24, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(x, y);
    await wait(gap);
    await page.mouse.click(x, y);
    await wait(100);
    expect(answers).toEqual([]);
    await form.getByText("The note.").waitFor({ timeout: 5000 });
    expect(
      await form.getByRole("button", { name: "Allow", exact: true }).isEnabled({ timeout: 2000 }),
    ).toBe(true);
  }, 60000);
}

test("repeating Enter after retry cannot approve the note", async () => {
  const { page, form, answers } = await chat(20);
  const retry = form.getByRole("button", { name: "Try again" });
  await retry.waitFor({ timeout: 10000 });
  expect(
    await form
      .getByRole("button", { name: "Don't allow" })
      .evaluate((button) => button === document.activeElement),
  ).toBe(true);
  await retry.press("Enter");
  await form.getByText("The note.").waitFor({ timeout: 5000 });
  await page.keyboard.press("Enter");
  await wait(100);
  expect(answers).toEqual([]);
}, 60000);
