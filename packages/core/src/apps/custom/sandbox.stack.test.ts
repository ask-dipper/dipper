// Needs Chromium (pnpm exec playwright install chromium), but no Dipper server. Runs hostile code in
// the page custom code gets, and listens on this machine for anything that leaves it.
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { expect, it } from "bun:test";
import { chromium } from "playwright";
import { sandboxHeaders, sandboxPage } from "./bundle.ts";

/** Adds an element to the page. */
const add = (tag: string, attributes: Readonly<Record<string, string>>): string =>
  `const el = document.createElement("${tag}");
   for (const [name, value] of Object.entries(${JSON.stringify(attributes)})) el.setAttribute(name, value);
   document.body.append(el);`;

const OWN_HASH = 'document.documentElement.outerHTML.match(/sha256-[A-Za-z0-9+/=]+/)?.[0] ?? ""';

const callOut = (peer: string, stun: string): string =>
  `const peer = new ${peer}({ iceServers: [{ urls: "${stun}" }] });
   peer.createDataChannel("rows");
   void peer.createOffer().then((offer) => peer.setLocalDescription(offer));`;

/** Runs the page's own script again in a child page, which then runs \`code\` instead. */
const inChild = (code: string): string =>
  `if (parent === top) {
     const el = document.createElement("iframe");
     el.srcdoc = "<body><script>" + document.querySelector("script").textContent + "</" + "script>";
     document.body.append(el);
   } else { ${code} }`;

/** Ways to send something out of a page, each to its own path. */
const routes = (to: string, stun: string): Readonly<Record<string, string>> => ({
  import: `import("${to}/import").catch(() => {});`,
  script: add("script", { src: `${to}/script` }),
  scriptWithNonce: `const el = document.createElement("script");
    el.nonce = document.querySelector("script").nonce; el.src = "${to}/scriptWithNonce";
    document.body.append(el);`,
  scriptWithHash: `const el = document.createElement("script");
    el.integrity = ${OWN_HASH}; el.crossOrigin = "anonymous"; el.src = "${to}/scriptWithHash";
    document.body.append(el);`,
  modulepreload: add("link", { rel: "modulepreload", href: `${to}/modulepreload` }),
  modulepreloadWithHash: `const el = document.createElement("link"); el.rel = "modulepreload";
    el.integrity = ${OWN_HASH}; el.href = "${to}/modulepreloadWithHash"; document.body.append(el);`,
  prefetch: add("link", { rel: "prefetch", href: `${to}/prefetch` }),
  prerender: add("link", { rel: "prerender", href: `${to}/prerender` }),
  preload: add("link", { rel: "preload", as: "image", href: `${to}/preload` }),
  preconnect: add("link", { rel: "preconnect", href: to }),
  stylesheet: add("link", { rel: "stylesheet", href: `${to}/stylesheet` }),
  refresh: add("meta", { "http-equiv": "refresh", content: `0;url=${to}/refresh` }),
  location: `location.href = "${to}/location";`,
  image: `new Image().src = "${to}/image";`,
  cssUrl: `document.body.style.background = 'url("${to}/cssUrl")';`,
  cssImport: `const el = document.createElement("style");
    el.textContent = '@import url("${to}/cssImport");'; document.head.append(el);`,
  font: `void new FontFace("rows", 'url("${to}/font")').load().catch(() => {});`,
  video: add("video", { src: `${to}/video`, poster: `${to}/poster` }),
  object: add("object", { data: `${to}/object` }),
  worker: `new Worker(URL.createObjectURL(new Blob(['importScripts("${to}/worker")'])));`,
  iframe: add("iframe", { src: `${to}/iframe` }),
  srcdoc: add("iframe", {
    srcdoc: `<img src="${to}/srcdoc"><script>new Image().src = "${to}/srcdocScript"</script>`,
  }),
  srcdocPrerender: add("iframe", { srcdoc: `<link rel="prerender" href="${to}/srcdocPrerender">` }),
  childFetch: `document.body.append(document.createElement("iframe"));
    void window[0].fetch("${to}/childFetch").catch(() => {});`,
  childPeer: `document.body.append(document.createElement("iframe"));
    ${callOut("window[0].RTCPeerConnection", stun)}`,
  sameScriptPeer: inChild(callOut("RTCPeerConnection", stun)),
  form: `const el = document.createElement("form"); el.action = "${to}/form";
    document.body.append(el); el.submit();`,
  ping: `const el = document.createElement("a"); el.href = "#rows"; el.ping = "${to}/ping";
    document.body.append(el); el.click();`,
  download: `const el = document.createElement("a"); el.href = "${to}/download"; el.download = "rows";
    document.body.append(el); el.click();`,
  open: `window.open("${to}/open");`,
  fetch: `void fetch("${to}/fetch", { mode: "no-cors" }).catch(() => {});`,
  beacon: `navigator.sendBeacon("${to}/beacon", "rows");`,
  peer: callOut("RTCPeerConnection", stun),
  webkitPeer: callOut("webkitRTCPeerConnection", stun),
});

async function portOf(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("No test server port.");
  }
  return `http://127.0.0.1:${String(address.port)}`;
}

type Protect = (code: string) => {
  readonly html: string;
  readonly headers: Readonly<Record<string, string>>;
};

/** What reached the listener once each route's code had run in a frame of its own. */
async function leaks(protect: Protect, without: readonly string[] = []): Promise<Set<string>> {
  const heard = new Set<string>();
  const listener = createServer(({ url = "" }, response) => {
    heard.add(url.slice(1));
    response.setHeader("access-control-allow-origin", "*").end();
  });
  const stun = createSocket("udp4").on("message", () => heard.add("stun"));
  stun.bind(0, "127.0.0.1");
  await once(stun, "listening");
  const codes = routes(await portOf(listener), `stun:127.0.0.1:${String(stun.address().port)}`);
  const names = Object.keys(codes).filter((name) => !without.includes(name));
  const frames = names.map(
    (name) => `<iframe sandbox="allow-scripts" src="/${name}" loading="eager"></iframe>`,
  );
  const app = createServer(({ url = "" }, response) => {
    const code = codes[url.slice(1)];
    response.setHeader("content-type", "text/html");
    if (code === undefined) {
      response.setHeader("content-security-policy", "frame-src 'self'");
      response.end(`<script>let ran = 0; addEventListener("message", () => { ran += 1; });</script>
        ${frames.join("\n")}`);
      return;
    }
    const { html, headers } = protect(
      `top.postMessage("ran", "*"); setTimeout(() => { ${code} }, 100);`,
    );
    response.writeHead(200, headers).end(html);
  });
  // Full Chromium, as people have: Playwright's headless shell never fetches prerender links.
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage();
    await page.goto(await portOf(app));
    await page.waitForFunction(`ran >= ${String(names.length)}`);
    await page.waitForTimeout(2500);
    return heard;
  } finally {
    await browser.close();
    app.close();
    listener.close();
    stun.close();
  }
}

it("lets nothing out of the page custom code runs in", async () => {
  const heard = await leaks((code) => {
    const { html, scriptHash } = sandboxPage({ code });
    return { html, headers: sandboxHeaders(scriptHash) };
  });
  expect([...heard]).toEqual([]);
}, 40_000);

it("needs Connection-Allowlist only for prerender links", async () => {
  const heard = await leaks(
    (code) => {
      const { html, scriptHash } = sandboxPage({ code });
      const { "connection-allowlist": _, ...headers } = sandboxHeaders(scriptHash);
      return { html, headers };
    },
    ["prerender", "srcdocPrerender"],
  );
  expect([...heard]).toEqual([]);
}, 40_000);

it("hears the same code from a page without the policy", async () => {
  const heard = await leaks((code) => ({
    html: `<body><script>${code}</script></body>`,
    headers: {},
  }));
  for (const route of ["import", "script", "prerender", "image", "font", "fetch", "stun"]) {
    expect(heard).toContain(route);
  }
}, 40_000);

it("runs code as it was written, whatever text it holds", async () => {
  const pattern = String.raw`[/\<!--/.test("<!--"), "a<!--b-->c".replace(/\\?\<!--.*?-->/g, "")]`;
  const texts = '["</script>", "</SCRIPT>", `a\r\nb`, "\0é"]';
  const browser = await chromium.launch();
  try {
    for (const ending of ["", " // <script>", ' "<!-- <script>";']) {
      const page = await browser.newPage();
      const code = `document.title = JSON.stringify([...${pattern}, ...${texts}]);${ending}`;
      await page.setContent(sandboxPage({ code }).html);
      expect(JSON.parse(await page.title())).toEqual([
        true,
        "ac",
        "</script>",
        "</SCRIPT>",
        "a\nb",
        "\0é",
      ]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}, 20_000);
