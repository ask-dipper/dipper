// The one place that launches a headless browser for captures and custom app interactions
// (concept/apps.md#headless-rendering). Load Playwright lazily to keep CLI startup fast.
import type { Browser, errors, Page } from "playwright";
import { toolEnv } from "../config.ts";
import { CommandError } from "../errors.ts";
import { untilAborted } from "../in-turn.ts";
import { RENDER_COOKIE } from "./render-token.ts";

/** How long the web server may take to send the page, before any dataset loads. */
const OPEN_TIMEOUT_MS = 30_000;
/** How long a page may take to load its datasets and draw. Cube itself gives up at 2 minutes. */
const DRAW_TIMEOUT_MS = 150_000;
/** A laptop screen, the only size Dipper lays apps out for. */
const VIEWPORT = { width: 1280, height: 800 };

/** The largest picture the AI model is sent, in bytes, as for an image a person pastes. */
export const MAX_SCREENSHOT_BYTES = 1_500_000;

/** The tallest picture the agent's AI model is sent, in pixels. Providers refuse taller ones. */
const MAX_SCREENSHOT_HEIGHT = 8000;

export interface Capture {
  /** The page to open, already carrying the person and the input values. */
  readonly url: string;
  /**
   * A PDF or PNG for a person to download, or a JPEG for the agent to look at: one pixel for each
   * of the page's, so it stays small enough to send to the AI model.
   */
  readonly format: "pdf" | "png" | "jpeg";
  /** A component's id, to capture only that component as a PNG or JPEG. */
  readonly component?: string | undefined;
  /** Short-lived render token sent as an HttpOnly cookie on hosted servers without the picker. */
  readonly renderToken?: string | undefined;
  /** A supplementary screenshot can stop early and leave time to use the data. */
  readonly signal?: AbortSignal;
}

/** Opens the page in Chromium and returns the PDF, PNG, or JPEG bytes. */
export async function capturePage(capture: Capture): Promise<Buffer> {
  return withRenderedPage(capture, async (page) => captured(page, capture));
}

async function launched(): Promise<Browser> {
  const { chromium } = await import("playwright");
  return chromium.launch({ env: toolEnv("chromium") }).catch((error: unknown) => {
    throw new CommandError(
      "upstream",
      "Chromium didn't start. Run pnpm exec playwright install chromium-headless-shell.",
      { cause: error },
    );
  });
}

async function signIn(page: Page, origin: string, renderToken: string | undefined): Promise<void> {
  if (renderToken === undefined) {
    return;
  }
  await page.context().addCookies([
    {
      name: RENDER_COOKIE,
      value: renderToken,
      url: origin,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
}

/** What a test document's server answered, and what its tests reported before the time ran out. */
export interface TestPage {
  readonly status: number;
  /** The answer's own text, when the server refused to send the tests. */
  readonly refusal?: string;
  /** What the tests wrote on the document. Unset when they never finished. */
  readonly report?: string;
}

/**
 * Opens one document of a custom app's small tests (custom/unit-tests.ts). The browser loads that
 * document and nothing else, so untrusted test code reaches no data, page or host.
 */
export async function runTestPage(
  target: Pick<Capture, "url" | "renderToken" | "signal">,
  timeout: number,
): Promise<TestPage> {
  const { errors } = await import("playwright");
  const { origin } = new URL(target.url);
  const browser = await launched();
  const run = async (): Promise<TestPage> => {
    const page = await browser.newPage({ viewport: VIEWPORT });
    await signIn(page, origin, target.renderToken);
    let opened = false;
    await page.route("**/*", async (route) => {
      if (opened) {
        return route.abort();
      }
      opened = true;
      return route.fallback();
    });
    const response = await page
      .goto(target.url, { waitUntil: "commit", timeout: OPEN_TIMEOUT_MS })
      .catch((error: unknown) => {
        throw new CommandError(
          "upstream",
          `Can't open ${origin}. Is Dipper's web server running?`,
          {
            cause: error,
          },
        );
      });
    const status = response?.status() ?? 0;
    if (response === null || status !== 200) {
      return { status, refusal: (await response?.text()) ?? "" };
    }
    try {
      const done = await page.waitForSelector("html[data-tests]", { state: "attached", timeout });
      return { status, report: (await done.getAttribute("data-tests")) ?? "" };
    } catch (error) {
      if (error instanceof errors.TimeoutError) {
        return { status };
      }
      throw error;
    }
  };
  try {
    return await untilAborted(run(), target.signal);
  } finally {
    await browser.close();
  }
}

/** The same private page, render identity, network limits and cleanup for every read. */
export async function withRenderedPage<T>(
  capture: Pick<Capture, "url" | "renderToken" | "signal">,
  read: (page: Page) => Promise<T>,
  observe?: (page: Page) => void,
): Promise<T> {
  const { errors } = await import("playwright");
  const browser = await launched();
  try {
    // With reduced motion on, the page draws everything still (DESIGN.md, "Motion"), so a capture
    // never catches a chart partway through drawing in.
    const page = await browser.newPage({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
    });
    const target = new URL(capture.url);
    const { origin } = target;
    await signIn(page, origin, capture.renderToken);
    await blockOutsideImages(page, origin);
    if (target.searchParams.has("customCapture")) {
      await restrictCustomFrame(page, target);
    }
    observe?.(page);
    await untilAborted(waitUntilReady(page, capture.url, errors.TimeoutError), capture.signal);
    return await untilAborted(read(page), capture.signal);
  } finally {
    await browser.close();
  }
}

/**
 * A table can draw an address from the data as a picture (concept/apps.md#images-and-links). This
 * browser runs inside Dipper's network, so it loads pictures only from Dipper's own server, and
 * an address in the data can't make it call another host.
 */
async function blockOutsideImages(page: Page, origin: string): Promise<void> {
  await page.route(
    (url) => url.origin !== origin && url.protocol !== "data:" && url.protocol !== "blob:",
    async (route) =>
      route.request().resourceType() === "image" ? route.abort() : route.fallback(),
  );
}

// A sandboxed iframe can still navigate itself. Don't let untrusted code use Chromium's
// network access to open another page, even on the local picker server.
async function restrictCustomFrame(page: Page, target: URL): Promise<void> {
  const framePath = `/api/custom-apps/${target.pathname.slice("/apps/".length)}/frame`;
  let opened = false;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== target.origin) {
      return route.abort();
    }
    if (!request.isNavigationRequest() || request.frame() === page.mainFrame()) {
      return route.fallback();
    }
    if (opened || url.pathname !== framePath) {
      return route.abort();
    }
    opened = true;
    return route.fallback();
  });
}

async function waitUntilReady(
  page: Page,
  url: string,
  TimeoutError: typeof errors.TimeoutError,
): Promise<void> {
  await page
    .goto(url, { waitUntil: "commit", timeout: OPEN_TIMEOUT_MS })
    .catch((error: unknown) => {
      throw new CommandError(
        "upstream",
        `Can't open ${new URL(url).origin}. Is Dipper's web server running?`,
        { cause: error },
      );
    });
  await page
    .waitForSelector("[data-ready]", { state: "attached", timeout: DRAW_TIMEOUT_MS })
    .catch((error: unknown) => {
      if (error instanceof TimeoutError) {
        throw new CommandError(
          "upstream",
          `The page didn't finish drawing within ${String(DRAW_TIMEOUT_MS / 1000)} seconds.`,
          { cause: error },
        );
      }
      throw error;
    });
}

/** One page as tall as the app, at screen width, so charts keep the layout they drew. */
async function pdfOf(page: Page): Promise<Buffer> {
  await page.emulateMedia({ media: "screen" });
  const box = await page.locator("body").boundingBox();
  return page.pdf({
    width: `${String(VIEWPORT.width)}px`,
    height: `${String(Math.ceil(box?.height ?? VIEWPORT.height))}px`,
    printBackground: true,
  });
}

/**
 * The web page names the app in its top bar, outside [data-app], and keeps the title in the app
 * hidden as [data-export-title]. A PNG of the whole app shows it, since it leaves the top bar out,
 * and hides the buttons in the filter bar, marked [data-export-hidden].
 */
const SHOW_TITLE =
  "[data-export-title] { display: block !important; } [data-export-hidden] { display: none !important; }";

async function captured(page: Page, { format, component }: Capture): Promise<Buffer> {
  if (format === "pdf") {
    return pdfOf(page);
  }
  const target = page.locator(
    component === undefined ? "[data-app]" : `[data-component="${component}"]`,
  );
  if (format === "png") {
    return target.screenshot({
      animations: "disabled",
      ...(component === undefined ? { style: SHOW_TITLE } : {}),
    });
  }
  const box = await target.boundingBox();
  if (box !== null && box.height > MAX_SCREENSHOT_HEIGHT) {
    throw new CommandError(
      "invalid_input",
      `The ${component === undefined ? "app" : "component"} is ${String(Math.ceil(box.height))} pixels tall, more than the ${String(MAX_SCREENSHOT_HEIGHT)} an AI model reads. Capture one component instead.`,
    );
  }
  return target.screenshot({
    animations: "disabled",
    type: "jpeg",
    quality: 80,
    scale: "css",
    ...(component === undefined ? { style: SHOW_TITLE } : {}),
  });
}
