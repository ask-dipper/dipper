const PUBLIC = new Set([
  "/privacy",
  "/privacy.html",
  "/favicon.ico",
  "/favicon.png",
  "/styles.css",
  "/plus-jakarta-sans.woff2",
  "/plus-jakarta-sans-license.txt",
  "/robots.txt",
  "/googlede63aef1afaba5d1",
  "/googlede63aef1afaba5d1.html",
]);
const COOKIE = "__Host-dipper-preview";
const DAY = 86400;
const encoder = new TextEncoder();

function prompt(message = "", status = 401) {
  return new Response(
    `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Private preview · Dipper</title>
<link rel="stylesheet" href="/styles.css">
</head><body><main>
<form class="login" action="/login" method="post">
<img src="/favicon.png" width="72" height="72" alt="Dipper">
<h1>Private preview</h1>
<label for="password">Password</label>
<input id="password" type="password" name="password" autocomplete="current-password" required>
${message ? `<p role="alert">${message}</p>` : ""}
<button type="submit">View preview</button>
</form></main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, noarchive",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        "Strict-Transport-Security": "max-age=86400",
        "Referrer-Policy": "same-origin",
      },
    },
  );
}

/**
 * Who a limit counts. One IPv6 customer gets a whole /64 of addresses, so those count as one;
 * otherwise a script could take a new address for every try.
 */
export function sender(request: Request): string {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!address.includes(":")) return address;
  const [left = [], right = []] = address
    .split("::")
    .map((half) => (half === "" ? [] : half.split(":")));
  const zeros = Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...zeros, ...right].slice(0, 4).join(":");
}

async function key(password: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function valid(request: Request, password: string) {
  const cookie = request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((part) => part.startsWith(COOKIE + "="));
  const match = cookie?.slice(COOKIE.length + 1).match(/^(\d{10})\.([A-Za-z0-9+/]{43}=)$/);
  if (!match || Number(match[1]) <= Date.now() / 1000) return false;
  const signature = Uint8Array.from(atob(match[2]!), (c) => c.charCodeAt(0));
  return crypto.subtle.verify("HMAC", await key(password), signature, encoder.encode(match[1]));
}

export async function gate(request: Request, env: Env & { SITE_PASSWORD?: string }, url: URL) {
  if (PUBLIC.has(url.pathname)) return null;
  const password = env.SITE_PASSWORD;
  if (url.pathname !== "/login" || request.method !== "POST") {
    return password && (await valid(request, password)) ? null : prompt();
  }
  if (request.headers.get("Origin") !== url.origin)
    return prompt("Open the preview and try again.", 403);
  const { success } = await env.SENDS.limit({ key: "login:" + sender(request) });
  if (!success) return prompt("Too many attempts. Try again in a minute.", 429);
  const length = Number(request.headers.get("Content-Length"));
  if (!password || !(length > 0 && length <= 4096)) return prompt("Sign-in is unavailable.");
  const entered = new URLSearchParams(await request.text()).get("password");
  const signingKey = await key(password);
  const check = encoder.encode("password check");
  const proof = await crypto.subtle.sign("HMAC", signingKey, check);
  if (!entered || !(await crypto.subtle.verify("HMAC", await key(entered), proof, check))) {
    return prompt("That password didn’t match. Try again.");
  }
  const expires = String(Math.floor(Date.now() / 1000) + DAY);
  const signature = await crypto.subtle.sign("HMAC", signingKey, encoder.encode(expires));
  const token = expires + "." + btoa(String.fromCharCode(...new Uint8Array(signature)));
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/",
      "Cache-Control": "no-store",
      "Set-Cookie": `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${DAY}`,
    },
  });
}
