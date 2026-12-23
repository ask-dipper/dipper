// Needs Chromium (pnpm exec playwright install chromium-headless-shell), but no Dipper server.
import { createServer } from "node:http";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { interact } from "./custom/interact.ts";
import { capturePage } from "./render.ts";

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
    const result = await interact({ url, owner: "sam@acme.com" }, [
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

describe("capturePage", () => {
  it("says the web server isn't running when nothing answers", async () => {
    expect(
      await rejectionOf(
        capturePage({
          url: "http://127.0.0.1:1/apps/weekly-sales",
          format: "png",
          owner: "sam@acme.com",
        }),
      ),
    ).toMatchObject({
      code: "upstream",
      message: "Can't open http://127.0.0.1:1. Is Dipper's web server running?",
    });
  });
});
