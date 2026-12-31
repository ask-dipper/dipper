// Needs Chromium (pnpm exec playwright install chromium-headless-shell), but no Dipper server.
import { createServer } from "node:http";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { interact } from "./custom/interact.ts";
import { capturePage, withRenderedPage } from "./render.ts";

const SAM = "sam@acme.com";

/** Answers every request with HTML while `use` runs, and gives it the server's origin. */
async function serving<T>(
  answer: (url: string) => string,
  use: (origin: string) => Promise<T>,
): Promise<T> {
  const server = createServer(({ url = "" }, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(answer(url));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("No test server port.");
    }
    return await use(`http://127.0.0.1:${String(address.port)}`);
  } finally {
    server.close();
  }
}

/** An app with one custom component, whose frame holds the HTML given for the page's name. */
const withComponent = (frames: Readonly<Record<string, string>>) => (url: string) => {
  const name = url.split("/").at(-1) ?? "";
  return url.startsWith("/api/app-components/")
    ? `<body style="margin:0">${frames[name] ?? ""}</body>`
    : `<title>App</title><body style="margin:0"><main data-app data-ready>
        <iframe sandbox="allow-scripts" style="border:0;width:600px;height:200px"
          src="/api/app-components/${name}"></iframe>
      </main>`;
};

/** A PDF without the time it was made. */
const undated = (pdf: Buffer) =>
  pdf.toString("latin1").replaceAll(/\/(?:Creation|Mod)Date.*/gu, "");

it("waits through a debounced read longer than the action timeout and keeps the previous step", async () => {
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<main data-app>
      <iframe sandbox="allow-scripts" data-ready data-reads='{"total":0,"reads":[]}'
        srcdoc="<button>Start</button><button onclick='parent.postMessage(1, &quot;*&quot;)'>Load</button>">
      </iframe>
    </main>
    <script>
      const frame = document.querySelector("iframe");
      addEventListener("message", () => setTimeout(() => {
        frame.removeAttribute("data-ready");
        frame.removeAttribute("data-reads");
        setTimeout(() => {
          frame.dataset.reads = JSON.stringify({total:1,reads:[{method:"dataset",dataset:"orders",ok:true}]});
          frame.dataset.ready = "";
        }, 4500);
      }, 200));
    </script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("No test server port.");
    }
    const url = `http://127.0.0.1:${String(address.port)}/apps/slow?customCapture=published`;
    const result = await interact({ url, owner: SAM }, [
      { click: "Start" },
      { click: "Load", expect: { dataset: "orders" } },
    ]);
    expect(result).toMatchObject({
      status: "passed",
      steps: [
        { target: "Start", reads: [] },
        { target: "Load", reads: [{ dataset: "orders" }] },
      ],
    });
  } finally {
    server.close();
  }
}, 30_000);

it("paints a component's frame far down a long app before reading it", async () => {
  const long = (url: string) =>
    url.startsWith("/api/app-components/")
      ? "<body>Chart</body>"
      : `<body style="margin:0"><main data-app data-ready><div style="height:5000px"></div>
          <iframe sandbox="allow-scripts" src="/api/app-components/long/frame"></iframe>
        </main>`;
  // Chromium runs no animation frames, and paints nothing, in a frame that is off the screen.
  const painting = await serving(long, async (origin) =>
    withRenderedPage({ url: `${origin}/apps/long`, owner: SAM }, async (page) => {
      const frame = page.frames().find((each) => each !== page.mainFrame());
      return frame?.evaluate(`new Promise((resolve) => setTimeout(() => {
        requestAnimationFrame(() => resolve(true));
        setTimeout(() => resolve(false), 500);
      }, 500))`);
    }),
  );
  expect(painting).toBe(true);
}, 30_000);

describe("capturePage", () => {
  it("says the web server isn't running when nothing answers", async () => {
    expect(
      await rejectionOf(
        capturePage({
          url: "http://127.0.0.1:1/apps/weekly-sales",
          format: "png",
          owner: SAM,
        }),
      ),
    ).toMatchObject({
      code: "upstream",
      message: "Can't open http://127.0.0.1:1. Is Dipper's web server running?",
    });
  });
});

const BAR = 'style="height:100px;background:#06c;width:';
const FINISHED = `<div ${BAR}500px"></div><div ${BAR}300px"></div>`;
/** One bar grows by script after a pause, as a chart library draws it, and one by CSS. */
const DRAWING_IN = `<style>@keyframes grow { from { width: 0 } }</style>
  <div id="bar" ${BAR}0"></div><div ${BAR}300px;animation:grow 8s"></div>
  <script>
    const start = performance.now() + 200;
    const step = (now) => {
      const part = Math.min(Math.max(now - start, 0) / 1500, 1);
      bar.style.width = part * 500 + "px";
      if (part < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  </script>`;

describe("a custom component's frame", () => {
  it("is captured once its drawing has stopped moving", async () => {
    const frames = { moving: DRAWING_IN, finished: FINISHED };
    await serving(withComponent(frames), async (origin) => {
      const captureAs = async (name: string, format: "pdf" | "png") =>
        capturePage({ url: `${origin}/apps/${name}`, format, owner: SAM });
      expect((await captureAs("moving", "png")).equals(await captureAs("finished", "png"))).toBe(
        true,
      );
      expect(undated(await captureAs("moving", "pdf"))).toBe(
        undated(await captureAs("finished", "pdf")),
      );
    });
  }, 60_000);

  it("is captured even if it never stops moving", async () => {
    const endless = `<p id="count"></p><script>
      const step = (now) => { count.textContent = now; requestAnimationFrame(step); };
      requestAnimationFrame(step);
    </script>`;
    const png = await serving(withComponent({ endless }), async (origin) =>
      capturePage({ url: `${origin}/apps/endless`, format: "png", owner: SAM }),
    );
    expect(png.length).toBeGreaterThan(0);
  }, 30_000);

  it("may hold frames of its own that never paint, or that come and go", async () => {
    const nested = `<iframe srcdoc="Hidden" style="display:none"></iframe><div id="slot"></div>
      <script>setInterval(() => { slot.innerHTML = '<iframe srcdoc="New"></iframe>'; }, 25)</script>`;
    await serving(withComponent({ nested }), async (origin) => {
      const started = Date.now();
      const pdf = await capturePage({ url: `${origin}/apps/nested`, format: "pdf", owner: SAM });
      expect(pdf.length).toBeGreaterThan(0);
      // Waiting for the hidden one to paint takes 20 seconds.
      expect(Date.now() - started).toBeLessThan(18_000);
    });
  }, 40_000);

  it("may go away during the capture, as a card's does when its code fails", async () => {
    // Asked for a frame to paint in, it takes itself away.
    const leaving = `<script>requestAnimationFrame = () => { parent.postMessage("leave", "*"); };</script>`;
    const answer = withComponent({ leaving });
    const page = (url: string): string =>
      `${answer(url)}<script>onmessage = () => document.querySelector("iframe").replaceWith("This card failed.");</script>`;
    await serving(page, async (origin) => {
      const png = await capturePage({ url: `${origin}/apps/leaving`, format: "png", owner: SAM });
      expect(png.length).toBeGreaterThan(0);
    });
  }, 30_000);

  // Locks its frame once the page is ready, for longer than a capture may take.
  const stuck = `<script>setTimeout(() => { const end = Date.now() + 90000; while (Date.now() < end); }, 600)</script>`;

  it("can't hold a capture forever", async () => {
    await serving(withComponent({ stuck }), async (origin) => {
      expect(
        await rejectionOf(
          capturePage({
            url: `${origin}/apps/stuck`,
            format: "pdf",
            owner: SAM,
            timeoutMs: 5000,
          }),
        ),
      ).toMatchObject({
        code: "upstream",
        message:
          "The app couldn't be captured within 5 seconds. Its custom code may be stuck. Try again, or check that code.",
      });
    });
  }, 30_000);

  it("can't keep the browser open once the caller stops waiting", async () => {
    await serving(withComponent({ stuck }), async (origin) => {
      const started = Date.now();
      const signal = AbortSignal.timeout(5000);
      await rejectionOf(
        capturePage({ url: `${origin}/apps/stuck`, format: "pdf", owner: SAM, signal }),
      );
      // It rejects only after the browser has closed.
      expect(Date.now() - started).toBeLessThan(20_000);
    });
  }, 30_000);

  it("keeps what WebGL drew", async () => {
    const kept = await serving(withComponent({ webgl: "<canvas></canvas>" }), async (origin) =>
      withRenderedPage({ url: `${origin}/apps/webgl`, owner: SAM }, async (page) =>
        page
          .frames()[1]
          ?.evaluate(
            `document.querySelector("canvas").getContext("webgl", { alpha: false }).getContextAttributes()`,
          ),
      ),
    );
    expect(kept).toMatchObject({ alpha: false, preserveDrawingBuffer: true });
  }, 30_000);

  it("isn't told about the sizes that printing gives it", async () => {
    // Its code asks for a picture named after each size it hears of.
    const sizes = `<script>
      const say = (what) => { new Image().src = "/heard/" + what; };
      let count = 0;
      new ResizeObserver(() => say("observer" + count++)).observe(document.documentElement);
      addEventListener("resize", () => say("resize" + innerWidth));
    </script>`;
    const heard: string[] = [];
    const page = withComponent({ sizes });
    const answer = (url: string) => {
      if (url.startsWith("/heard/")) {
        heard.push(url);
      }
      return page(url);
    };
    await serving(answer, async (origin) =>
      withRenderedPage({ url: `${origin}/apps/sizes`, owner: SAM }, async (open) => {
        const [, frame] = open.frames();
        await frame?.evaluate("holdSize()");
        const before = heard.length;
        expect(before).toBeGreaterThan(0);
        await open.setViewportSize({ width: 900, height: 900 });
        await open.addStyleTag({ content: "iframe { width: 1200px !important; }" });
        await open.pdf();
        await open.waitForTimeout(300);
        expect(heard.length).toBe(before);
      }),
    );
  }, 30_000);

  it("keeps its size and pixel ratio while a PDF is made", async () => {
    // The browser closes once it has the PDF, often before a resize that printing causes. So its code
    // makes one as printing starts, and waits until each request is answered. The answer itself is
    // refused, since a sandboxed frame has no origin.
    const ratios = `<script>
      const say = (what) => {
        const request = new XMLHttpRequest();
        request.open("GET", "/heard/" + what + devicePixelRatio, false);
        try { request.send(); } catch {}
      };
      addEventListener("resize", () => say("resize"));
      addEventListener("beforeprint", () => {
        say("print");
        dispatchEvent(new Event("resize"));
      });
    </script>`;
    const heard: string[] = [];
    const page = withComponent({ ratios });
    const answer = (url: string) => {
      if (url.startsWith("/heard/")) {
        heard.push(url);
      }
      return page(url);
    };
    await serving(answer, async (origin) =>
      capturePage({ url: `${origin}/apps/ratios`, format: "pdf", owner: SAM }),
    );
    // The page can still settle its size before the PDF, and its code may hear of that.
    const printed = heard.indexOf("/heard/print2");
    expect(heard.slice(printed)).toEqual(["/heard/print2"]);
  }, 30_000);
});

it("draws a tall app's picture clear of the bars that stay at the top", async () => {
  const app = (url: string) => `<body style="margin:0">
    <nav style="position:${url.endsWith("sticky") ? "sticky" : "static"};top:0;height:60px;background:#c00"></nav>
    <main data-app data-ready><h1>Orders</h1><p>Total</p><div style="height:3000px"></div><p>End</p></main>`;
  await serving(app, async (origin) => {
    const shot = async (name: string) =>
      capturePage({ url: `${origin}/apps/${name}`, format: "png", owner: SAM });
    expect((await shot("sticky")).equals(await shot("static"))).toBe(true);
  });
}, 30_000);

it("refuses a PNG too tall for Chromium to draw to the end", async () => {
  const app = () =>
    `<body style="margin:0"><main data-app data-ready style="height:21000px"></main>`;
  await serving(app, async (origin) => {
    const url = `${origin}/apps/tall`;
    expect(await rejectionOf(capturePage({ url, format: "png", owner: SAM }))).toHaveProperty(
      "message",
      "The app is 21000 pixels tall, more than the 20000 a PNG can show. Download the PDF, or one card's PNG, instead.",
    );
    expect((await capturePage({ url, format: "pdf", owner: SAM })).length).toBeGreaterThan(0);
  });
}, 30_000);
