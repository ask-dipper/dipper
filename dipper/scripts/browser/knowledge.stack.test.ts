// Exercise the same reads as chat with real note revisions, two private sessions and the page.
import { contextFor, postgresStores, readTestStack, runCommand } from "@dipper/core";
import { expect, onTestFinished, test } from "bun:test";
import { copyAcmeRepo, openBrowser } from "../test/browser.ts";

test("shares a titled note, finds an alias, and follows a correction to the exact version", async () => {
  const repoDir = await copyAcmeRepo();
  const stack = readTestStack();
  const auth = { secret: "s".repeat(32) };
  const stores = await postgresStores(
    stack.databaseUrl,
    (error) => {
      throw error;
    },
    { makeTables: true },
  );
  onTestFinished(stores.close);
  const admin = "maya@acme.com";
  const maya = await contextFor(
    { ...stack, repoDir, auth },
    admin,
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  const browser = await openBrowser({ repoDir, email: "sam@acme.com", auth, stores });
  const { page } = browser;
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const original = "Why we moved the launch";
  await browser.goto("/knowledge");
  await button("Add a note").click();
  await page.getByRole("textbox", { name: "The note" }).fill("We waited two days for the samples.");
  expect(await button("Save for everyone").isDisabled()).toBe(true);
  await title.fill(original);
  for (const [name, words] of [
    ["Topics", "Spring collection"],
    ["Also called", "April drop"],
  ] as const) {
    const field = page.getByRole("combobox", { name });
    await field.fill(words);
    await field.press("Enter");
  }
  await button("Save for everyone").click();
  await button(/^Why we moved the launch/).waitFor();
  await browser.signInAs(admin);
  await browser.goto("/knowledge");
  await page.getByRole("searchbox", { name: "Search" }).fill("april DROP");
  const spring = page.getByRole("region", { name: "Spring collection" });
  await spring.getByRole("button", { name: /Why we moved the launch.*April drop/ }).click();
  await button("Correct").click();
  await title.fill("Samples came on Tuesday");
  await page.getByRole("textbox", { name: "Your correction" }).fill("They arrived one day late.");
  await button("Publish correction").click();
  await button(/Why we moved the launch.*Corrected/).waitFor();
  await page.getByRole("radio", { name: "Changes" }).click();
  await page.getByRole("searchbox", { name: "Search" }).clear();
  await button("See what it corrects: Samples came on Tuesday").click();
  await page.getByRole("heading", { name: original }).waitFor();
  const url = new URL(page.url());
  expect(url.searchParams.get("revision")).toBeTruthy();
  await page.reload();
  const detail = page.getByRole("complementary", { name: "Note" });
  await detail.getByText("We waited two days for the samples.").waitFor();
  await detail.getByRole("button", { name: /Samples came on Tuesday/ }).click();
  await detail.getByText("They arrived one day late.").waitFor();
  expect(browser.errors).toEqual([]);
}, 90_000);

test("keeps a restricted note from everyone else, and shows an admin what each person always gets", async () => {
  const repoDir = await copyAcmeRepo();
  const stack = readTestStack();
  const auth = { secret: "s".repeat(32) };
  const stores = await postgresStores(
    stack.databaseUrl,
    (error) => {
      throw error;
    },
    { makeTables: true },
  );
  onTestFinished(stores.close);
  const admin = "maya@acme.com";
  const maya = await contextFor(
    { ...stack, repoDir, auth },
    admin,
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  const browser = await openBrowser({ repoDir, email: admin, auth, stores });
  const { page } = browser;
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const pick = async (choice: string, name: string) =>
    page
      .getByRole("radiogroup", { name: choice, exact: true })
      .getByRole("radio", { name, exact: true })
      .click();
  const title = "How we plan the outlet";
  await browser.goto("/knowledge");
  await button("Add a note").click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByRole("textbox", { name: "The note" }).fill("The outlet closes in May.");
  await pick("Who can read it", "Some people");
  expect(await button("Save for these people").isDisabled()).toBe(true);
  await page.getByRole("checkbox", { name: "Admins" }).click();
  await pick("When Dipper reads it", "In every answer");
  await button("Save for these people").click();
  const always = page.getByRole("region", { name: "In every answer" });
  await always.getByRole("button", { name: /^In every answer: / }).click();
  await always.getByRole("button", { name: title }).waitFor();
  await always.getByRole("combobox", { name: "Preview as" }).click();
  await page.getByRole("option", { name: "sam@acme.com" }).click();
  await always.getByRole("button", { name: /^In every answer for sam@acme.com: / }).waitFor();
  expect(await always.getByRole("button", { name: title }).count()).toBe(0);
  await browser.signInAs("sam@acme.com");
  await browser.goto("/knowledge");
  await page.getByRole("searchbox", { name: "Search" }).fill(title);
  await page.getByText(/^Nothing matches/).waitFor();
  expect(browser.errors).toEqual([]);
}, 90_000);
