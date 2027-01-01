// Needs Chromium, but no stack. Compiles custom code and runs it in the frame a page gives it.
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "bun:test";
import { sandboxHeaders, sandboxPage } from "@dipper/core";
import { openTestPage } from "../../../scripts/test/browser.ts";
import { createCustomBundler } from "./custom-bundler.ts";

const PROPS = {
  type: "dipper:props",
  seq: 1,
  data: null,
  datasets: {},
  inputs: {},
  defaults: {},
  loading: false,
  options: {},
  colors: {},
};

/** A page with one frame, which keeps the frame's errors on its body. */
const HOST = `<body><iframe sandbox="allow-scripts" src="/frame" width="600" height="400"></iframe>
<script>
  const frame = document.querySelector("iframe");
  addEventListener("message", ({ data }) => {
    if (data.type === "dipper:hello") frame.contentWindow.postMessage(${JSON.stringify(PROPS)}, "*");
    if (data.type === "dipper:error") document.body.dataset.error ??= data.message;
    if (data.type === "dipper:drawn") document.body.dataset.drawn = "";
    if (data.type === "dipper:request") {
      const ok = data.method === "tables.page";
      const answer = ok ? { ok, result: { records: [], total: 7 } } : { ok, error: "Refused." };
      frame.contentWindow.postMessage({ type: "dipper:response", id: data.id, ...answer }, "*");
    }
  });
</script>`;

/** Opens a page whose frame holds the code. */
async function open(code: string, kind: "app" | "component" = "component") {
  const files = { "index.tsx": code };
  const input = { kind, id: "frame", entry: "index.tsx", files } as const;
  const { scriptHash, html } = sandboxPage(await createCustomBundler()(input));
  const server = createServer(({ url }, response) => {
    const headers = url === "/frame" ? sandboxHeaders(scriptHash) : {};
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers });
    response.end(url === "/frame" ? html : HOST);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("No test server port.");
  }
  const page = await openTestPage();
  page.once("close", () => server.close());
  await page.goto(`http://127.0.0.1:${String(address.port)}/`);
  return page;
}

async function errorOf(code: string, kind?: "app"): Promise<string | null> {
  const page = await open(code, kind);
  const body = page.locator("body[data-error]");
  await body.waitFor({ timeout: 25_000 });
  const error = await body.getAttribute("data-error");
  await page.close();
  return error;
}

it("tells the page what went wrong in plain words", async () => {
  expect(
    await errorOf(
      "const config = JSON.parse('{}'); const width = config.size.width; export default () => <p>{width}</p>;",
    ),
  ).toBe("Cannot read properties of undefined (reading 'width')");
  expect(await errorOf('export default "hello";')).toBe(
    "The code's default export isn't a React component. Export a function that draws it.",
  );
  expect(
    await errorOf("const row = JSON.parse('{\"a\":1}'); export default () => <p>{row}</p>;"),
  ).toBe("The component draws an object. Draw one of its fields instead, or join them as text.");
}, 60_000);

it("stops one that awaits but never lets the browser have a turn, and no loop that does", async () => {
  const card = (wait: string): string => `import { useEffect, useState } from "react";
export default function Card() {
  const [says, setSays] = useState("");
  useEffect(() => {
    const run = async () => {
      const start = performance.now();
      while (performance.now() - start < 7000) await ${wait};
      setSays("done");
    };
    run().catch((error) => setSays(error.message));
  }, []);
  return <p>{says}</p>;
}`;
  const say = async (wait: string): Promise<string | null> => {
    const page = await open(card(wait));
    const text = page.frameLocator("iframe").locator("p:not(:empty)");
    const said = await text.textContent({ timeout: 25_000 });
    await page.close();
    return said;
  };
  expect(await Promise.all([say("null"), say("new Promise(requestAnimationFrame)")])).toEqual([
    "This code loops without ending (index.tsx:7).",
    "done",
  ]);
}, 60_000);

it("draws at the page's sizes, with memo, confetti, and a picture the code made", async () => {
  const page = await open(`
import { memo, useEffect, useState } from "react";
import confetti from "canvas-confetti";
export default memo(function Card() {
  const [done, setDone] = useState(false);
  const [picture, setPicture] = useState("");
  useEffect(() => {
    void Promise.resolve(confetti({ particleCount: 5, ticks: 5 })).then(() => setDone(true));
    document.createElement("canvas").toBlob((blob) => blob && setPicture(URL.createObjectURL(blob)));
  }, []);
  return <><button className="text-sm">Go</button>{done && <p>fired</p>}<img alt="" src={picture} /></>;
});`);
  const frame = page.frameLocator("iframe");
  await frame.getByText("fired").waitFor();
  await page.waitForSelector("body[data-drawn]");
  await page.keyboard.press("Tab");
  const inside = page.frames().find((each) => each !== page.mainFrame());
  const seen = await inside?.evaluate(`(() => {
    const button = getComputedStyle(document.querySelector("button"));
    const [html, body] = [document.documentElement, document.body].map(getComputedStyle);
    return {
      html: html.fontSize, body: body.fontSize, button: button.fontSize,
      outline: button.outlineStyle + " " + button.outlineWidth,
      picture: document.querySelector("img").naturalWidth > 0,
    };
  })()`);
  expect(seen).toEqual({
    html: "16px",
    body: "14px",
    button: "14px",
    outline: "solid 2px",
    picture: true,
  });
  expect(await page.locator("body").getAttribute("data-error")).toBeNull();
}, 60_000);

it("runs an app saved with the SDK's old name, and says why one doesn't load", async () => {
  const page = await open(
    `import { useEffect, useState } from "react";
import { dipper } from "@dipper/app-sdk";
const early = dipper.tables.page("notes");
export default function App() {
  const [total, setTotal] = useState(0);
  useEffect(() => {
    void dipper.navigate("/nowhere");
    void early.then((found) => setTotal(found.total));
  }, []);
  return <button onClick={() => { throw new Error("One bad click"); }}>{total} notes</button>;
}`,
    "app",
  );
  await page.frameLocator("iframe").getByText("7 notes").click();
  await Bun.sleep(200);
  // Neither a refused call the app doesn't catch nor a click that fails takes it down.
  expect(await page.locator("body").getAttribute("data-error")).toBeNull();
  await page.close();
  expect(await errorOf("const a = JSON.parse('{}'); export default a.b.c;", "app")).toBe(
    "Cannot read properties of undefined (reading 'c')",
  );
}, 60_000);
