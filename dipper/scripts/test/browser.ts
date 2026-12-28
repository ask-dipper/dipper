// Shared Playwright harness for browser E2E tests against the disposable Acme stack.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach } from "bun:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import { scriptedAgent, type ScriptedReply } from "@dipper/agent/testing";
import {
  contextFor,
  memoryStores,
  openSchedule,
  readTestStack,
  toolEnv,
  type Config,
  type OpenStores,
} from "@dipper/core";
import {
  closeServers,
  copyRepoSnapshot,
  fakeSignIn,
  startTestServer,
} from "@dipper/server/testing";
import { destinationOf, watchRequestFailures } from "./browser-network.ts";
import { tempFolder } from "./temp-folder.ts";

// One test can open several sessions. Stop all clients before closeServers tears down
// their shared connections, and before onTestFinished removes the temporary folders.
const browsers: Browser[] = [];
const workers: { readonly stop: (graceMs: number) => Promise<void> }[] = [];
afterEach(async () => {
  try {
    await Promise.all(browsers.splice(0).map(async (browser) => browser.close()));
    await Promise.all(workers.splice(0).map(async (worker) => worker.stop(1000)));
  } finally {
    await closeServers();
  }
});

export async function openTestPage(): Promise<Page> {
  const browser: Browser = await chromium.launch({ env: toolEnv("chromium") });
  browsers.push(browser);
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 },
  });

  const page = await context.newPage();
  watchRequestFailures(page);
  return page;
}

export interface BrowserSession {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly origin: string;
  readonly errors: string[];
  /** Navigates to a path on the test server. */
  goto(path?: string): Promise<void>;
  /** Switches the signed-in person for subsequent page loads and API calls. */
  signInAs(email: string): Promise<void>;
}

export interface BrowserOptions {
  /** Initial signed-in person from Acme's access.yaml. */
  readonly email: string;
  /** Share the same personal data with the scripted agent and the real server. */
  readonly stores?: OpenStores;
  readonly auth?: Config["auth"];
  /** Scripted chat replies. When set, chat is enabled on the real server. */
  readonly replies?: readonly (ScriptedReply | (() => ScriptedReply))[];
  /** Custom repo copy for tests that mutate files, instead of the shared stack repo. */
  readonly repoDir?: string;
  /** Keep Dipper's files where the stack's Cube reads drafts from, for a test that has it run one. */
  readonly cubeDrafts?: boolean;
}

function cookieEmail(cookie: string | undefined): string | undefined {
  const match = /(?:^|;\s*)e2e_user=([^;]+)/u.exec(cookie ?? "");
  return match?.[1] === undefined ? undefined : decodeURIComponent(match[1]);
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 500) {
      errors.push(`HTTP ${String(response.status())} ${destinationOf(response.url())}`);
    }
  });
  return errors;
}

async function createAgent(
  stack: ReturnType<typeof readTestStack>,
  repoDir: string,
  dataDir: string,
  { replies, stores }: BrowserOptions,
) {
  if (replies === undefined) {
    return undefined;
  }
  return scriptedAgent({
    repoDir,
    apiUrl: stack.cube.apiUrl,
    cube: stack.cube,
    dataDir,
    ...(stores
      ? {
          routines: stores.routines,
          captureContext: async (email) =>
            contextFor({ ...stack, repoDir, dataDir }, email, { name: "chat" }, { stores }),
        }
      : {}),
    replies,
  });
}

/** Does work that waits, such as a routine's run, as the hosted server's timers do. */
function startWork(
  config: Config,
  stores: OpenStores,
  agent: Awaited<ReturnType<typeof createAgent>>,
): void {
  const schedule = openSchedule(config, stores, {
    ...(agent === undefined
      ? {}
      : { agent: async () => Promise.resolve({ routineRunner: agent.routineRunner }) }),
    report: (_pass, error) => {
      throw error;
    },
  });
  workers.push(schedule.startWork());
}

/** Stores in memory that keep the action log too, and end the test at any error. */
export const testStores = (): OpenStores =>
  memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );

/** Copies the stack's Acme repo into a temp folder for tests that commit writes. */
export async function copyAcmeRepo(): Promise<string> {
  const dir = await tempFolder();
  await copyRepoSnapshot(readTestStack().repoDir, dir);
  return dir;
}

/** Gives Priya, an editor of the Acme repo, the warehouse scope (concept/access.md#warehouse-access). */
export async function givePriyaWarehouse(repoDir: string): Promise<void> {
  const file = join(repoDir, "access.yaml");
  const priya = "email: priya@acme.com, role: editor, groups: [marketing]";
  const people = await readFile(file, "utf8");
  if (!people.includes(priya)) {
    throw new Error("access.yaml has no line for priya@acme.com as this expects it.");
  }
  await writeFile(file, people.replace(priya, `${priya}, scopes: [warehouse]`));
}

/**
 * Boots the real Dipper web server + built UI against the disposable Acme stack and opens a
 * Chromium page signed in as `options.email`. Cleaned up automatically when the test ends.
 */
export async function openBrowser(options: BrowserOptions): Promise<BrowserSession> {
  const stack = { ...readTestStack(), ...(options.auth && { auth: options.auth }) };
  const repoDir = options.repoDir ?? stack.repoDir;
  const dataDir = (options.cubeDrafts === true ? stack.dataDir : undefined) ?? (await tempFolder());

  const signIn = fakeSignIn({
    methods: ["email"],
    emailOf: async (headers) => Promise.resolve(cookieEmail(headers.cookie)),
  });

  const agent = await createAgent(stack, repoDir, dataDir, options);
  const config = { ...stack, repoDir, dataDir, webUrl: "http://127.0.0.1:0" };
  const { stores } = options;
  const { origin } = await startTestServer(
    { signIn, agent, ...(stores ? { stores } : {}) },
    config,
  );
  if (stores !== undefined) {
    startWork(config, stores, agent);
  }
  const page = await openTestPage();
  const context = page.context();

  const signInAs = async (email: string) => {
    // Leave the last person's page first, so nothing it still asks for goes out signed out.
    await page.goto("about:blank");
    await context.clearCookies();
    await context.addCookies([
      { name: "e2e_user", value: encodeURIComponent(email), url: origin, httpOnly: true },
    ]);
  };
  await signInAs(options.email);

  const errors = watchErrors(page);
  const goto = async (path = "/") => {
    await page.goto(`${origin}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  };

  return { page, context, origin, errors, goto, signInAs };
}

/** Opens the chat panel once the page offers it, and returns the panel. */
export async function openChat(page: Page): Promise<Locator> {
  await page.locator('button[title^="Ask Dipper ("]').click({ timeout: 45_000 });
  return page.getByRole("complementary", { name: "Ask Dipper" });
}

/** Sends a message from the open chat panel. */
export async function sendChat(panel: Locator, text: string): Promise<void> {
  await panel.getByRole("textbox").fill(text);
  await panel.getByRole("button", { name: "Send" }).click();
}
