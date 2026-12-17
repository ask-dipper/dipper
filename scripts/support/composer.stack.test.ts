// A real browser distinguishes user input from synthetic events.
import { expect, test, onTestFinished } from "bun:test";
import { chromium } from "playwright";
import { toolEnv } from "@dipper/core";
import {
  composerSends,
  composerText,
  clickAction,
  editorAction,
  attached,
  gesture,
} from "./composer.ts";
import { record } from "./relay.ts";

async function composer() {
  const browser = await chromium.launch({ env: toolEnv("chromium") });
  onTestFinished(async () => browser.close());
  const page = await browser.newPage();
  await page.setContent(
    '<aside data-dipper-chat="one"><div role="textbox" class="ProseMirror" contenteditable="true"><p>Test</p></div><button aria-label="Send"></button></aside>',
  );
  const editor = page.getByRole("textbox");
  return { page, editor };
}

test("reads metric decorations, mentions, skills and paragraph breaks without changing the box", async () => {
  const { editor } = await composer();
  await editor.evaluate((node) => {
    node.innerHTML = [
      '<p><span data-type="mention" data-skill="weekly-review">Weekly review</span> for <span data-metric="orders.count">orders</span></p>',
      '<p>Use <span data-type="mention" data-mention="app:weekly">@Weekly (sales)</span> and <span data-type="mention" data-component="trend">@Trend</span></p>',
      "<p><br></p><p>How much?</p>",
    ].join("");
  });
  const unchanged = await editor.innerHTML();
  expect(await editor.evaluate(composerText)).toBe(
    "/weekly-review for [orders](metric:orders.count)\nUse [Weekly sales](app:weekly) and [Trend](component:trend)\n\nHow much?",
  );
  expect(await editor.innerHTML()).toBe(unchanged);
});

test("only a matching, one-time, trusted send can open or continue a chat", async () => {
  const { page, editor } = await composer();
  const capture = await page.evaluateHandle<ReturnType<typeof composerSends>>(
    `(${composerSends.toString()})(${record.toString()},${composerText.toString()},${clickAction.toString()},${editorAction.toString()},${attached.toString()},${gesture.toString()})`,
  );
  const take = async (id: string, text: string) =>
    capture.evaluate((guard, request) => guard.take(request), {
      method: "POST",
      path: `/api/chat/conversations/${id}/messages`,
      fromComposer: true,
      body: { text },
    });
  const send = page.getByRole("button", { name: "Send" });
  await editor.dispatchEvent("keydown", { key: "Enter" });
  await send.evaluate((button) => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await editor.evaluate((node) => {
    node.replaceChildren();
  });
  expect(await take("one", "Test")).toBe(false);
  await editor.evaluate((node) => {
    node.innerHTML = "<p>Visible</p>";
  });
  await send.click();
  expect(await take("one", "Visible")).toBe(false);
  await send.click();
  await editor.evaluate((node) => {
    node.replaceChildren();
  });
  expect(await take("one", "Replaced")).toBe(false);
  expect(await take("one", "Visible")).toBe(false);
  await editor.evaluate((node) => {
    node.innerHTML = "<p>Visible</p>";
  });
  await send.click();
  await editor.evaluate((node) => {
    node.replaceChildren();
  });
  expect(await take("two", "Visible")).toBe(false);
  expect(await take("one", "Visible")).toBe(true);
  expect(await take("one", "Visible")).toBe(false);
  await page.evaluate(() => {
    document.body.innerHTML =
      '<button>Unrelated</button><button data-dipper-launch>Ask in chat</button><button data-dipper-next="Orders">Starter</button>';
  });
  await page.getByText("Unrelated").click();
  expect(await take("new", "Unattended")).toBe(false);
  await page.getByText("Starter").click();
  expect(await take("new", "Substituted")).toBe(false);
  await page.getByText("Ask in chat").click();
  expect(await take("new", "Question")).toBe("opening");
  expect(await take("new", "Question")).toBe(false);
  await page.evaluate(() => {
    document.body.innerHTML = "<input data-dipper-launch>";
  });
  const answer = page.getByRole("textbox");
  await answer.fill("Sales");
  await answer.click();
  expect(await take("skill", "Unattended")).toBe(false);
  await answer.press("Enter");
  expect(await take("skill", "/why-did-this-change Sales")).toBe("opening");
});
