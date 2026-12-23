// Needs Chromium (pnpm exec playwright install chromium-headless-shell), but no Dipper server.
// Runs code that tries to take data out of a custom app's frame, in a real browser.
import { createSocket } from "node:dgram";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { chromium, type Browser } from "playwright";
import { sandboxDocument, sandboxFrameHeaders } from "./bundle.ts";

/** Everything that reached the outside, over HTTP or UDP. */
const hits: string[] = [];
const outside = createServer((request, response) => {
  hits.push(request.url ?? "");
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("content-type", "text/javascript");
  response.end("globalThis.ranOutsideCode = true;");
});
const stun = createSocket("udp4", () => hits.push("udp"));
let documents: ReturnType<typeof sandboxDocument>;
/** The page around the frame, with the policy Dipper's pages have. */
const dipper = createServer((request, response) => {
  response.setHeader("content-type", "text/html");
  if (request.url === "/frame") {
    response.writeHead(200, sandboxFrameHeaders(documents.scriptHash));
    response.end(documents.html);
    return;
  }
  response.setHeader("content-security-policy", "frame-src 'self'");
  response.end('<iframe sandbox="allow-scripts" src="/frame"></iframe>');
});
let browser: Browser;

function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("No test server port.");
  }
  return address.port;
}

beforeAll(async () => {
  await Promise.all([
    new Promise<void>((resolve) => outside.listen(0, "127.0.0.1", resolve)),
    new Promise<void>((resolve) => dipper.listen(0, "127.0.0.1", resolve)),
    new Promise<void>((resolve) => stun.bind(0, "127.0.0.1", resolve)),
  ]);
  browser = await chromium.launch();
}, 30_000);

afterAll(async () => {
  await browser.close();
  outside.close();
  dipper.close();
  stun.close();
});

/** Runs `code` in the frame, gives it a moment to send, and returns what the frame then holds. */
async function run(code: string): Promise<{ text: string; hits: string[] }> {
  hits.length = 0;
  documents = sandboxDocument({
    code: `const OUT = "http://127.0.0.1:${String(portOf(outside))}/";
const STUN = "stun:127.0.0.1:${String(stun.address().port)}";
const root = document.getElementById("root");
root.textContent = "ran";
${code}`,
  });
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${String(portOf(dipper))}/`);
    const body = page.frameLocator("iframe").locator("#root");
    const text = await body.textContent({ timeout: 5_000 }).catch(() => "gone");
    await page.waitForTimeout(700);
    return { text: text ?? "", hits: [...hits] };
  } finally {
    await page.close();
  }
}

const element = (tag: string, attributes: Record<string, string>): string => `
const made = document.createElement(${JSON.stringify(tag)});
const source = document.querySelector("script");
made.nonce = source.nonce;
for (const [name, value] of Object.entries(${JSON.stringify(attributes)})) {
  made.setAttribute(name, value.replace("OUT/", OUT));
}
document.head.append(made);`;

const CONNECT = `
  const peer = new Peer({ iceServers: [{ urls: STUN }] });
  peer.createDataChannel("x");
  void peer.createOffer().then((offer) => peer.setLocalDescription(offer));`;

const ROUTES: Record<string, string> = {
  "an import()": `void import(OUT + "import").catch(() => undefined);`,
  "a script tag": element("script", { src: "OUT/script" }),
  "a script tag that repeats the page's hash": `
const hashed = document.createElement("script");
hashed.integrity = document.documentElement.outerHTML.match(/sha256-[A-Za-z0-9+/=]+/)[0];
hashed.crossOrigin = "anonymous";
hashed.src = OUT + "hashed";
document.head.append(hashed);`,
  "an inline script": element("script", {}).replace(
    "document.head",
    'made.textContent = "fetch(OUT)"; document.head',
  ),
  fetch: `void fetch(OUT + "fetch", { mode: "no-cors" }).catch(() => undefined);`,
  "a beacon": `navigator.sendBeacon(OUT + "beacon", "data");`,
  "an image": `new Image().src = OUT + "image";`,
  "a style's address": element("style", {}).replace(
    "document.head",
    "made.textContent = `@import '${OUT}css'; body { background: url(${OUT}bg) }`; document.head",
  ),
  "a prefetch link": element("link", { rel: "prefetch", href: "OUT/prefetch" }),
  "a preload link": element("link", { rel: "preload", as: "script", href: "OUT/preload" }),
  "a modulepreload link": element("link", { rel: "modulepreload", href: "OUT/modulepreload" }),
  "a frame": element("iframe", { src: "OUT/frame" }).replace("document.head", "document.body"),
  "a new window": `window.open(OUT + "window");`,
  "a form": `const form = document.createElement("form");
form.action = OUT + "form"; document.body.append(form); form.submit();`,
  "going to another page": `location.href = OUT + "navigate";`,
  "a refresh tag": element("meta", { "http-equiv": "refresh", content: "0;url=OUT/refresh" }),
  "a link's ping": `const link = document.createElement("a");
link.href = "#"; link.ping = OUT + "ping"; document.body.append(link); link.click();`,
  "a peer connection": `const Peer = globalThis.RTCPeerConnection; if (Peer) {${CONNECT}}`,
  "a peer connection from an empty frame": `const child = document.createElement("iframe");
document.body.append(child);
const Peer = child.contentWindow.RTCPeerConnection; if (Peer) {${CONNECT}}`,
};

describe("a custom app's frame", () => {
  it("runs the app's own code, whatever text it holds", async () => {
    const odd = 'root.textContent = ["</script>", "<!-- <script>", `a\r\nb`, "\0é"].join("|");';
    expect(await run(odd)).toEqual({ text: "</script>|<!-- <script>|a\nb|\0é", hits: [] });
  }, 20_000);

  it("keeps patterns and capitals in the app's code as they were", async () => {
    const code = String.raw`root.textContent = [/\<!--/.test("<!--"), "a<!--b-->c".replace(/\\?\<!--.*?-->/g, ""),
  "</SCRIPT>"].join("|");`;
    const text = "true|ac|</SCRIPT>";
    expect(await run(code)).toEqual({ text, hits: [] });
    expect(await run(`${code} // <script>`)).toEqual({ text, hits: [] });
  }, 20_000);

  for (const [route, code] of Object.entries(ROUTES)) {
    it(`sends nothing out through ${route}`, async () => {
      expect((await run(code)).hits).toEqual([]);
    }, 20_000);
  }
});
