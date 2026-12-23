// Needs Chromium (pnpm exec playwright install chromium-headless-shell), but no Dipper server.
import { createServer } from "node:http";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { interact } from "./custom/interact.ts";
import { capturePage, withRenderedPage } from "./render.ts";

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
    const result = await interact({ url }, [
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
  const server = createServer(({ url = "" }, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(
      url.startsWith("/api/app-components/")
        ? "<body>Chart</body>"
        : `<body style="margin:0"><main data-app data-ready><div style="height:5000px"></div>
            <iframe sandbox="allow-scripts" src="/api/app-components/long/frame"></iframe>
          </main>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("No test server port.");
    }
    const url = `http://127.0.0.1:${String(address.port)}/apps/long`;
    // Chromium runs no animation frames, and paints nothing, in a frame that is off the screen.
    const painting = await withRenderedPage({ url }, async (page) => {
      const frame = page.frames().find((each) => each !== page.mainFrame());
      return frame?.evaluate(`new Promise((resolve) => setTimeout(() => {
        requestAnimationFrame(() => resolve(true));
        setTimeout(() => resolve(false), 500);
      }, 500))`);
    });
    expect(painting).toBe(true);
  } finally {
    server.close();
  }
}, 30_000);

describe("capturePage", () => {
  it("says the web server isn't running when nothing answers", async () => {
    expect(
      await rejectionOf(
        capturePage({ url: "http://127.0.0.1:1/apps/weekly-sales", format: "png" }),
      ),
    ).toMatchObject({
      code: "upstream",
      message: "Can't open http://127.0.0.1:1. Is Dipper's web server running?",
    });
  });
});
