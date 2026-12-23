// The one place that launches a headless browser for captures and custom app interactions
// (concept/apps.md#headless-rendering). Load Playwright lazily to keep CLI startup fast.
import type { errors, Page } from "playwright";
import { setTimeout as delay } from "node:timers/promises";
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
/**
 * Pixels per CSS pixel. The browser itself starts at this scale too: emulating it for the page alone
 * doesn't reach a sandboxed frame, which then measures itself at half its size.
 */
const SCALE = 2;
/** How long the custom components' frames may take to paint, once all of them are on the screen. */
const PAINT_TIMEOUT_MS = 10_000;
/** Where the server sends a custom component's frame from. */
const COMPONENT_FRAMES = "/api/app-components/";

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

/** The same private page, render identity, network limits and cleanup for every read. */
export async function withRenderedPage<T>(
  capture: Pick<Capture, "url" | "renderToken" | "signal">,
  read: (page: Page) => Promise<T>,
  observe?: (page: Page) => void,
): Promise<T> {
  const { chromium, errors } = await import("playwright");
  const browser = await chromium
    .launch({ env: toolEnv("chromium"), args: [`--force-device-scale-factor=${String(SCALE)}`] })
    .catch((error: unknown) => {
      throw new CommandError(
        "upstream",
        "Chromium didn't start. Run pnpm exec playwright install chromium-headless-shell.",
        { cause: error },
      );
    });
  try {
    // With reduced motion on, the page draws everything still (DESIGN.md, "Motion"), so a capture
    // never catches a chart partway through drawing in.
    const page = await browser.newPage({
      viewport: VIEWPORT,
      deviceScaleFactor: SCALE,
      reducedMotion: "reduce",
    });
    const target = new URL(capture.url);
    const { origin } = target;
    if (capture.renderToken !== undefined) {
      await page.context().addCookies([
        {
          name: RENDER_COOKIE,
          value: capture.renderToken,
          url: origin,
          httpOnly: true,
          sameSite: "Strict",
        },
      ]);
    }
    await blockOutsideImages(page, origin);
    if (target.searchParams.has("customCapture")) {
      await restrictCustomFrame(page, target);
    } else {
      await restrictComponentFrames(page, origin);
    }
    observe?.(page);
    await untilAborted(waitUntilReady(page, capture.url, errors.TimeoutError), capture.signal);
    await untilAborted(paintFrames(page, errors.TimeoutError), capture.signal);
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

/** The same for the frames of a dashboard's custom components, which only load their own code. */
async function restrictComponentFrames(page: Page, origin: string): Promise<void> {
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (!request.isNavigationRequest() || request.frame() === page.mainFrame()) {
      return route.fallback();
    }
    const url = new URL(request.url());
    return url.origin === origin && url.pathname.startsWith(COMPONENT_FRAMES)
      ? route.fallback()
      : route.abort();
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
  await waitUntilDrawn(page, TimeoutError);
}

async function waitUntilDrawn(page: Page, TimeoutError: typeof errors.TimeoutError): Promise<void> {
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

/** Runs in a frame: long enough for its code to measure itself and draw again. */
const PAINTED = `(async () => {
  for (let count = 0; count < 4; count += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
})()`;

const componentFrames = (page: Page) =>
  page
    .frames()
    .filter((frame) => new URL(frame.url(), page.url()).pathname.startsWith(COMPONENT_FRAMES));

async function heightOf(page: Page): Promise<number> {
  const box = await page.locator("body").boundingBox();
  return Math.max(Math.ceil(box?.height ?? 0), VIEWPORT.height);
}

/**
 * Chromium neither sizes nor paints a sandboxed frame that is off the screen, so an app with custom
 * components gets a screen as tall as the page. Its code may then draw again at its real size.
 */
async function paintFrames(page: Page, TimeoutError: typeof errors.TimeoutError): Promise<void> {
  const frames = componentFrames(page);
  if (frames.length === 0) {
    return;
  }
  await page.setViewportSize({ ...VIEWPORT, height: await heightOf(page) });
  const painted = async () =>
    // Code that never lets go of its frame would hold this open, so it gives up in the end.
    Promise.race([
      delay(PAINT_TIMEOUT_MS, undefined, { ref: false }),
      Promise.all(frames.map(async (frame) => frame.evaluate(PAINTED))),
    ]);
  await painted();
  await waitUntilDrawn(page, TimeoutError);
  await painted();
}

/** One page as tall as the app, at screen width, so charts keep the layout they drew. */
async function pdfOf(page: Page): Promise<Buffer> {
  await page.emulateMedia({ media: "screen" });
  // Printing sets a frame's pixel ratio to 1, which makes a chart library resize its canvas. That
  // clears it, and the page prints before it is drawn again, so the ratio is held still.
  for (const frame of componentFrames(page)) {
    await frame.evaluate(
      `Object.defineProperty(window, "devicePixelRatio", { value: devicePixelRatio })`,
    );
  }
  return page.pdf({
    width: `${String(VIEWPORT.width)}px`,
    height: `${String(await heightOf(page))}px`,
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
