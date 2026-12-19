// Browser E2E: real Better Auth magic-link sign-in flow and 401 session-expiry recovery dialog.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, onTestFinished, test } from "bun:test";
import { chromium } from "playwright";
import { readTestStack, toolEnv } from "@dipper/core";
import { onFreePort } from "@dipper/server";
import { closeServers, startSignIn, startTestServer } from "@dipper/server/testing";

const SECRET = "a-browser-e2e-test-secret-at-least-32-chars";

describe("browser real magic-link sign-in and session expiry", () => {
  test("signs in via magic link and shows the signed-out recovery dialog after revocation", async () => {
    const stack = readTestStack();
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-auth-e2e-"));
    onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));

    const origin = await onFreePort("http://127.0.0.1:41000");
    const sent = new Map<string, string>();
    const signIn = await startSignIn({
      secret: SECRET,
      baseUrl: origin,
      database: new DatabaseSync(":memory:"),
      sendLink: async (email, link) => {
        sent.set(email, link);
        return Promise.resolve();
      },
      isListed: async (email) => Promise.resolve(email === "sam@acme.com"),
    });

    await startTestServer({ dev: true, signIn }, { ...stack, dataDir, webUrl: origin });
    onTestFinished(closeServers);

    const browser = await chromium.launch({ env: toolEnv("chromium") });
    onTestFinished(async () => browser.close());
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    // Unauthenticated visitor sees the real Sign in page.
    await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.getByRole("heading", { name: "Sign in to Dipper" }).waitFor({ timeout: 45_000 });
    await page.getByLabel("Email").fill("sam@acme.com");
    await page.getByRole("button", { name: "Email me a link" }).click();
    await page.getByText(/Check sam@acme\.com for a link to sign in/i).waitFor({ timeout: 20_000 });

    const link = sent.get("sam@acme.com");
    expect(link).toBeDefined();
    if (link === undefined) {
      throw new Error("Expected a magic link to be sent.");
    }

    // Following the emailed link sets the real Better Auth cookie and lands on Home.
    await page.goto(link, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const nav = page.getByRole("navigation", { name: "Pages" });
    await nav.waitFor({ timeout: 30_000 });

    // Revoking the session server-side makes the next UI API call answer 401 and show the prompt.
    await signIn.tokens.revokeAll("sam@acme.com");
    const signedOut = page.getByRole("heading", { name: /You’ve been signed out/i });
    await Promise.race([
      signedOut.waitFor({ timeout: 20_000 }),
      nav
        .getByRole("link", { name: "Apps", exact: true })
        .click({ timeout: 20_000 })
        .catch(() => undefined),
    ]);
    await signedOut.waitFor({ timeout: 20_000 });
    expect(pageErrors).toEqual([]);
  }, 120_000);

  test("creates a personal API token, shows it once, and revokes it in Settings", async () => {
    const stack = readTestStack();
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-tokens-e2e-"));
    onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));

    const origin = await onFreePort("http://127.0.0.1:41100");
    const sent = new Map<string, string>();
    const signIn = await startSignIn({
      secret: SECRET,
      baseUrl: origin,
      database: new DatabaseSync(":memory:"),
      sendLink: async (email, link) => {
        sent.set(email, link);
        return Promise.resolve();
      },
      isListed: async (email) => Promise.resolve(email === "maya@acme.com"),
    });

    await startTestServer({ dev: true, signIn }, { ...stack, dataDir, webUrl: origin });
    onTestFinished(closeServers);

    const browser = await chromium.launch({ env: toolEnv("chromium") });
    onTestFinished(async () => browser.close());
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    // Sign in as Maya via real magic link.
    await page.goto(`${origin}/settings/tokens`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.getByRole("heading", { name: "Sign in to Dipper" }).waitFor({ timeout: 45_000 });
    await page.getByLabel("Email").fill("maya@acme.com");
    await page.getByRole("button", { name: "Email me a link" }).click();
    await page
      .getByText(/Check maya@acme\.com for a link to sign in/i)
      .waitFor({ timeout: 20_000 });
    const link = sent.get("maya@acme.com");
    if (link === undefined) {
      throw new Error("Expected a magic link for maya@acme.com.");
    }
    await page.goto(link, { waitUntil: "domcontentloaded", timeout: 60_000 });

    // Create a personal API token and confirm the secret is shown once.
    await page.getByLabel("Name").waitFor({ timeout: 30_000 });
    await page.getByLabel("Name").fill("E2E test token");
    await page.getByRole("button", { name: "Make token" }).click();
    await page.locator('[aria-label="Your new token"]').waitFor({ timeout: 20_000 });

    // Reload: the one-time secret is gone, while the token stays listed.
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.getByText("E2E test token").waitFor({ timeout: 30_000 });
    expect(await page.locator('[aria-label="Your new token"]').count()).toBe(0);

    // Revoke the token and confirm it disappears.
    await page
      .getByRole("button", { name: /Revoke/i })
      .first()
      .click();
    await page.getByRole("button", { name: "Yes, revoke" }).click();
    await page.getByText("E2E test token").waitFor({ state: "detached", timeout: 20_000 });
    expect(pageErrors).toEqual([]);
  }, 120_000);
});
