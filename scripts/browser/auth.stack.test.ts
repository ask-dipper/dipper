// Browser E2E: real Better Auth magic-link sign-in flow and 401 session-expiry recovery dialog.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, onTestFinished, test } from "bun:test";
import { readTestStack } from "@dipper/core";
import { onFreePort } from "@dipper/server";
import { startSignIn, startTestServer } from "@dipper/server/testing";
import { openTestPage } from "../test/browser.ts";

const SECRET = "a-browser-e2e-test-secret-at-least-32-chars";

/** Starts Dipper with real sign-in for one listed person, who follows the emailed link to the path. */
async function signInByLink(email: string, path = "/") {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-auth-e2e-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));

  const origin = await onFreePort("http://127.0.0.1:41000");
  const sent = new Map<string, string>();
  const signIn = await startSignIn({
    secret: SECRET,
    baseUrl: origin,
    database: new DatabaseSync(":memory:"),
    sendLink: async (to, link) => {
      sent.set(to, link);
      return Promise.resolve();
    },
    isListed: async (asked) => Promise.resolve(asked === email),
  });

  await startTestServer({ signIn }, { ...readTestStack(), dataDir, webUrl: origin });
  const page = await openTestPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  // Unauthenticated visitor sees the real Sign in page.
  await page.goto(`${origin}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByRole("heading", { name: "Sign in to Dipper" }).waitFor({ timeout: 45_000 });
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a link" }).click();
  await page.getByText(`Check ${email} for a link to sign in`).waitFor({ timeout: 20_000 });

  const link = sent.get(email);
  if (link === undefined) {
    throw new Error("Expected a magic link to be sent.");
  }
  // Following the emailed link sets the real Better Auth cookie.
  await page.goto(link, { waitUntil: "domcontentloaded", timeout: 60_000 });
  return { page, signIn, pageErrors };
}

describe("browser real magic-link sign-in and session expiry", () => {
  test("signs in via magic link and shows the signed-out recovery dialog after revocation", async () => {
    const { page, signIn, pageErrors } = await signInByLink("sam@acme.com");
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
    const { page, pageErrors } = await signInByLink("maya@acme.com", "/settings/tokens");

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
