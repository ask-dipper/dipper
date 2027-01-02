// The one place that launches a headless browser for captures and custom app interactions
// (concept/apps.md#headless-rendering). Load Playwright lazily to keep CLI startup fast.
import type { Browser, errors, Frame, Locator, Page } from "playwright";
import { setTimeout as delay } from "node:timers/promises";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "@dipper/contracts";
import { toolEnv } from "../config.ts";
import { CommandError } from "../errors.ts";
import { createGate } from "../gate.ts";
import { untilAborted } from "../in-turn.ts";
import {
  BROWSER_WAIT_MS,
  CAPTURE_TIMEOUT_MS,
  DRAW_TIMEOUT_MS,
  OPEN_TIMEOUT_MS,
  PAINT_TIMEOUT_MS,
} from "./render-limits.ts";
import { RENDER_COOKIE } from "./render-token.ts";

/** A laptop screen, the only size Dipper lays apps out for. */
const VIEWPORT = { width: 1280, height: 800 };
/**
 * Pixels per CSS pixel. The browser itself starts at this scale too: emulating it for the page alone
 * doesn't reach a sandboxed frame, which then measures itself at half its size.
 */
const SCALE = 2;
/** How long custom code may keep moving. A drawing that never stops is captured as it is then. */
const SETTLE_TIMEOUT_MS = 5000;
/** How far apart to look for movement, and how many looks in a row must match. */
const LOOK_EVERY_MS = 200;
const STILL_LOOKS = 2;
/** How long the steps before a picture may take, as long as app.custom.interact's. */
const BEFORE_TIMEOUT_MS = 150_000;
/** Where the server sends a custom component's frame from. */
const COMPONENT_FRAMES = "/api/app-components/";

/**
 * How many browsers run, at about 350 MB each. A page being drawn may wait for SQL or a
 * calculation, but never for a browser: contextFor gives a render no page address to open. A wait
 * may outlast the longest job, so one behind a slow page gets its turn and isn't refused.
 */
const browsers = createGate({
  name: "browsers",
  slots: 2,
  perOwner: 1,
  waitingPerOwner: 10,
  waiting: 20,
  waitMs: BROWSER_WAIT_MS,
});

/** The largest picture the AI model is sent, in bytes, as for an image a person pastes. */
export const MAX_SCREENSHOT_BYTES = 1_500_000;

/** The tallest picture the agent's AI model is sent, in pixels. Providers refuse taller ones. */
export const MAX_SCREENSHOT_HEIGHT = 8000;

/** The tallest PNG a person can download. Chromium leaves the bottom of a much taller one blank. */
const MAX_PNG_HEIGHT = 20_000;

export interface Capture {
  /** The email of the person it is for, who takes turns with others for a browser. */
  readonly owner: string;
  /** The page to open, already carrying the person and the input values. */
  readonly url: string;
  /**
   * A PDF or PNG for a person to download, or a JPEG for the agent to look at: one pixel for each
   * of the page's, so it stays small enough to send to the AI model.
   */
  readonly format: "pdf" | "png" | "jpeg";
  /** A component's id, to capture only that component as a PNG or JPEG. */
  readonly component?: string | undefined;
  /**
   * Makes the short-lived render token sent as an HttpOnly cookie on hosted servers without the
   * picker. Called once there is a browser, since a token made before could run out in line.
   */
  readonly renderToken?: (() => string) | undefined;
  /** Sets the page up before it opens, such as to answer some of its requests here. */
  readonly prepare?: ((page: Page) => Promise<void>) | undefined;
  /** What to do on the page once it has drawn, before its picture, such as opening a dialog. */
  readonly before?: ((page: Page) => Promise<void>) | undefined;
  /** A supplementary screenshot can stop early and leave time to use the data. */
  readonly signal?: AbortSignal | undefined;
  /** In place of CAPTURE_TIMEOUT_MS. Only tests set it, so they needn't wait out a minute. */
  readonly timeoutMs?: number | undefined;
}

/** Opens the page in Chromium and returns the PDF, PNG, or JPEG bytes. */
export async function capturePage(capture: Capture): Promise<Buffer> {
  return withRenderedPage(capture, async (page) => {
    if (capture.before !== undefined) {
      await inTime(capture.before(page), BEFORE_TIMEOUT_MS);
    }
    // The one limit on the whole capture, in place of Playwright's own on each step.
    page.setDefaultTimeout(0);
    return inTime(captured(page, capture), capture.timeoutMs ?? CAPTURE_TIMEOUT_MS);
  });
}

/** What page to draw, and for whom. */
export type RenderTarget = Pick<Capture, "url" | "renderToken" | "owner" | "signal" | "prepare">;

/** The caller then closes the browser, which ends whatever still runs in it. */
async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  const tooLate = async (): Promise<never> => {
    await delay(ms, undefined, { ref: false });
    throw new CommandError(
      "upstream",
      `The app couldn't be captured within ${String(ms / 1000)} seconds. Its custom code may be stuck. Try again, or check that code.`,
    );
  };
  return Promise.race([work, tooLate()]);
}

/**
 * Runs in the page and every frame before any other code there. A WebGL canvas is empty again once
 * it is on the screen unless it keeps its drawing, so a capture could find it blank. And printing
 * briefly changes a frame's size and pixel ratio, which would make its code draw again at the wrong
 * size, so `holdSize` hides both from it.
 */
const PREPARE_FRAME = `(() => {
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    const kept = String(type).includes("webgl")
      ? { ...options, preserveDrawingBuffer: true }
      : options;
    return getContext.call(this, type, kept);
  };
  let held = false;
  window.ResizeObserver = class extends ResizeObserver {
    constructor(callback) {
      super(function (...sizes) {
        if (!held) callback.apply(this, sizes);
      });
    }
  };
  addEventListener("resize", (event) => {
    if (held) event.stopImmediatePropagation();
  }, true);
  window.holdSize = () => {
    held = true;
    Object.defineProperty(window, "devicePixelRatio", { value: devicePixelRatio });
  };
})()`;

async function launched(): Promise<Browser> {
  const { chromium } = await import("playwright");
  return chromium
    .launch({ env: toolEnv("chromium"), args: [`--force-device-scale-factor=${String(SCALE)}`] })
    .catch((error: unknown) => {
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
 * document and nothing else, so untrusted test code reaches no data, page or host. It takes its
 * turn for a browser like every other read.
 */
export async function runTestPage(target: RenderTarget, timeout: number): Promise<TestPage> {
  return browsers.run(target.owner, target.signal, async () => testInBrowser(target, timeout));
}

async function testInBrowser(target: RenderTarget, timeout: number): Promise<TestPage> {
  const { errors } = await import("playwright");
  const { origin } = new URL(target.url);
  const renderToken = target.renderToken?.();
  const browser = await launched();
  const run = async (): Promise<TestPage> => {
    const page = await browser.newPage({ viewport: VIEWPORT });
    await signIn(page, origin, renderToken);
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

/**
 * The same private page, render identity, network limits and cleanup for every read. `observe` is
 * given the page once its browser has started, before it opens.
 */
export async function withRenderedPage<T>(
  target: RenderTarget,
  read: (page: Page) => Promise<T>,
  observe?: (page: Page) => void,
): Promise<T> {
  return browsers.run(target.owner, target.signal, async () => inBrowser(target, read, observe));
}

async function inBrowser<T>(
  capture: RenderTarget,
  read: (page: Page) => Promise<T>,
  observe: ((page: Page) => void) | undefined,
): Promise<T> {
  const { errors } = await import("playwright");
  const renderToken = capture.renderToken?.();
  const browser = await launched();
  try {
    // With reduced motion on, the page draws everything still (DESIGN.md, "Motion"), so a capture
    // never catches a chart partway through drawing in.
    const page = await browser.newPage({
      viewport: VIEWPORT,
      deviceScaleFactor: SCALE,
      reducedMotion: "reduce",
    });
    await page.addInitScript(PREPARE_FRAME);
    const target = new URL(capture.url);
    const { origin } = target;
    await signIn(page, origin, renderToken);
    await blockOutsideImages(page, origin);
    if (target.searchParams.has("customCapture")) {
      await restrictCustomFrame(page, target);
    } else {
      await restrictComponentFrames(page, origin);
    }
    // After the limits above, since the newest route answers first.
    await capture.prepare?.(page);
    observe?.(page);
    await untilAborted(waitUntilReady(page, capture.url, errors.TimeoutError), capture.signal);
    await untilAborted(paintWhole(page, errors.TimeoutError), capture.signal);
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

/**
 * The frames that hold custom code: a component's, or a custom app's. Frames that code adds inside
 * its own are left out: a hidden one never paints, and one can go away while it is waited for.
 */
const codeFrames = (page: Page): Frame[] => page.mainFrame().childFrames();

/** Runs `script` in each such frame. A card whose code fails meanwhile takes its frame away. */
async function inCodeFrames(page: Page, script: string): Promise<void> {
  await Promise.all(
    codeFrames(page).map(async (frame) => {
      try {
        await frame.evaluate(script);
      } catch (error) {
        if (!frame.isDetached()) {
          throw error;
        }
      }
    }),
  );
}

async function heightOf(page: Page): Promise<number> {
  const box = await page.locator("body").boundingBox();
  return Math.max(Math.ceil(box?.height ?? 0), VIEWPORT.height);
}

/**
 * Leaves a deck's slides alone on the page, and says whether it is one. Dipper's top bar would push
 * each slide off the page of the PDF made for it.
 */
async function slidesAlone(page: Page): Promise<boolean> {
  return page.evaluate(`(() => {
    const slides = document.querySelector("[data-slides-export]");
    if (slides !== null) document.body.replaceChildren(slides);
    return slides !== null;
  })()`);
}

/**
 * The screen grows as tall as the page, and as wide as a deck's slides. On a shorter one, the bars that stay at the top cover part of
 * the app in its picture, and Chromium neither sizes nor paints a sandboxed frame that is off the
 * screen. Charts and custom code may then draw again at their real size.
 */
async function paintWhole(page: Page, TimeoutError: typeof errors.TimeoutError): Promise<void> {
  const width = (await slidesAlone(page)) ? SLIDE_WIDTH : VIEWPORT.width;
  await page.setViewportSize({ width, height: await heightOf(page) });
  const painted = async () =>
    // Code that never lets go of its frame would hold this open, so it gives up in the end.
    Promise.race([
      delay(PAINT_TIMEOUT_MS, undefined, { ref: false }),
      Promise.all([page.evaluate(PAINTED), inCodeFrames(page, PAINTED)]),
    ]);
  await painted();
  await waitUntilDrawn(page, TimeoutError);
  await painted();
}

/**
 * Chart libraries draw in over a second or so whatever the page asks for, which leaves bars short of
 * their values. Dipper's own components draw still, so only custom code is waited for.
 */
async function settle(target: Locator): Promise<void> {
  if ((await target.locator("iframe").count()) === 0) {
    return;
  }
  // Playwright finishes the CSS animations that end.
  const look = async () => target.screenshot({ animations: "disabled", scale: "css" });
  const giveUp = Date.now() + SETTLE_TIMEOUT_MS;
  let last = await look();
  let still = 0;
  while (still < STILL_LOOKS && Date.now() < giveUp) {
    await delay(LOOK_EVERY_MS);
    const next = await look();
    still = next.equals(last) ? still + 1 : 0;
    last = next;
  }
}

/** One page as tall as the app, or one page per slide for slide decks. */
async function pdfOf(page: Page): Promise<Buffer> {
  await inCodeFrames(page, "window.holdSize?.()");
  const isSlides = (await page.locator("[data-slides-export]").count()) > 0;
  if (isSlides) {
    return page.pdf({
      width: `${String(SLIDE_WIDTH)}px`,
      height: `${String(SLIDE_HEIGHT)}px`,
      printBackground: true,
    });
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
  const target = page.locator(
    component === undefined ? "[data-app]" : `[data-component="${component}"]`,
  );
  if (format === "pdf") {
    await page.emulateMedia({ media: "screen" });
    await settle(target);
    return pdfOf(page);
  }
  checkHeight((await target.boundingBox())?.height ?? 0, format, component);
  await settle(target);
  return target.screenshot({
    animations: "disabled",
    ...(format === "jpeg" ? { type: "jpeg", quality: 80, scale: "css" } : {}),
    ...(component === undefined ? { style: SHOW_TITLE } : {}),
  });
}

function checkHeight(height: number, format: "png" | "jpeg", component: string | undefined): void {
  const part = component === undefined ? "app" : "component";
  const tall = `The ${part} is ${String(Math.ceil(height))} pixels tall`;
  if (format === "jpeg" && height > MAX_SCREENSHOT_HEIGHT) {
    throw new CommandError(
      "invalid_input",
      `${tall}, more than the ${String(MAX_SCREENSHOT_HEIGHT)} an AI model reads. Capture one component instead.`,
    );
  }
  if (format === "png" && height > MAX_PNG_HEIGHT) {
    throw new CommandError(
      "invalid_input",
      `${tall}, more than the ${String(MAX_PNG_HEIGHT)} a PNG can show. ${component === undefined ? "Download the PDF, or one card's PNG, instead." : "Download its CSV instead."}`,
    );
  }
}
