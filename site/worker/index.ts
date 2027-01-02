import { gate, sender } from "./access.ts";
import { FIELD_LIMITS, TRAP_FIELD } from "../src/interest-fields.ts";

const FORM_PATH = "/api/interest";

/**
 * The most a form's body can take. A browser posting the form without the page's script encodes
 * each character as up to 12 bytes (%XX for each of 4 UTF-8 bytes), so 2,454 characters across
 * the fields come to about 29,500 bytes.
 */
const MAX_BODY = 32_768;

/** The address a browser's email field accepts, with at least one dot in the domain. */
const EMAIL =
  /^[a-zA-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/u;

/**
 * Control characters, and the ones that flip the direction of text, which could garble the
 * terminal that later lists what people sent. Line breaks stay.
 */
const UNSAFE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** The privacy page promises entries are deleted 12 months after they were sent. */
const FORGET_OLD = `DELETE FROM interest
  WHERE sent_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-12 months')`;

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

/** A send the Worker turns down, with the status and the words the person sees. */
class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

interface Sent {
  readonly email: string;
  readonly brand: string;
  readonly note: string;
}

/** The page's own script asks for JSON. A browser posting the form itself gets a page. */
function wantsJson(request: Request): boolean {
  return (request.headers.get("Accept") ?? "").includes("application/json");
}

/** A page that loads only the site's own style sheet and picture, and runs nothing. */
const PAGE_HEADERS = {
  ...HEADERS,
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
} as const;

function escaped(text: string): string {
  return text.replace(/[&<>"']/gu, (character) => `&#${character.codePointAt(0)};`);
}

/** The page a browser posting the form without the page's script lands on when a send fails. */
function page(message: string): string {
  return `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex">
  <title>That didn’t send · Dipper</title>
  <link rel="icon" href="/favicon.ico">
  <link rel="stylesheet" href="/styles.css">
</head><body><main>
  <img width="80" height="80" alt="" src="/favicon.png">
  <h1>That didn’t send</h1>
  <p>${escaped(message)}</p>
  <p><a href="/">Back to Dipper</a></p>
</main></body></html>
`;
}

function reply(request: Request, status: number, message: string): Response {
  if (wantsJson(request)) {
    return Response.json({ message }, { status, headers: HEADERS });
  }
  return new Response(page(message), { status, headers: PAGE_HEADERS });
}

function thanked(request: Request, url: URL): Response {
  if (wantsJson(request)) {
    return Response.json({ message: "Thanks." }, { headers: HEADERS });
  }
  return new Response(null, {
    status: 303,
    headers: { ...HEADERS, Location: new URL("/thanks", url).href },
  });
}

/**
 * Browsers say which site a request comes from. Turning down other sites keeps a page elsewhere
 * from sending the form through its visitors' browsers. Browsers too old to send Sec-Fetch-Site
 * still send Origin, except "null" when the site asks for no referrer, as askdipper.com does.
 */
function fromThisSite(request: Request, url: URL): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null) {
    return site === "same-origin";
  }
  const origin = request.headers.get("Origin");
  return origin === null || origin === "null" || origin === url.origin;
}

async function readForm(request: Request): Promise<FormData> {
  const length = Number(request.headers.get("Content-Length"));
  if (!Number.isInteger(length) || length <= 0) {
    throw new Refusal(411, "Send the form with its length.");
  }
  if (length > MAX_BODY) {
    throw new Refusal(413, "That’s more than the form takes.");
  }
  try {
    return await request.formData();
  } catch (error) {
    throw new Refusal(400, "Send the form’s fields.", { cause: error });
  }
}

function field(form: FormData, name: keyof typeof FIELD_LIMITS): string {
  const value = form.get(name);
  const text = typeof value === "string" ? value.replace(UNSAFE, "").trim() : "";
  if (text.length > FIELD_LIMITS[name]) {
    throw new Refusal(400, `The ${name} is too long.`);
  }
  return text;
}

function parse(form: FormData): Sent {
  const email = field(form, "email");
  if (!EMAIL.test(email)) {
    throw new Refusal(400, "Check the email address and send it again.");
  }
  return { email, brand: field(form, "brand"), note: field(form, "note") };
}

async function receive(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "POST") {
    const response = reply(request, 405, "Send the form with POST.");
    response.headers.set("Allow", "POST");
    return response;
  }
  if (!fromThisSite(request, url)) {
    throw new Refusal(403, "Send the form from askdipper.com.");
  }
  const { success } = await env.SENDS.limit({ key: sender(request) });
  if (!success) {
    throw new Refusal(429, "That’s a lot of tries. Wait a minute and send it again.");
  }
  const form = await readForm(request);
  // A bot that filled the hidden field is thanked like a person, so it has nothing to learn.
  if (form.get(TRAP_FIELD)) {
    return thanked(request, url);
  }
  const sent = parse(form);
  await env.DB.prepare("INSERT INTO interest (email, brand, note) VALUES (?1, ?2, ?3)")
    .bind(sent.email, sent.brand, sent.note)
    .run();
  return thanked(request, url);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const blocked = await gate(request, env, url);
    if (blocked) {
      // The page's script can't show the sign-in page, so it gets the words instead.
      return url.pathname === FORM_PATH && wantsJson(request)
        ? reply(
            request,
            401,
            "Your preview session ended. Open this site in a new tab and sign in, then send it again.",
          )
        : blocked;
    }
    if (!url.pathname.startsWith("/api/")) {
      const asset = await env.ASSETS.fetch(request);
      const response = new Response(asset.body, asset);
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.set("X-Robots-Tag", "noindex, noarchive");
      return response;
    }
    if (url.pathname !== FORM_PATH) {
      return reply(request, 404, "Not found.");
    }
    try {
      return await receive(request, env, url);
    } catch (error) {
      if (error instanceof Refusal) {
        return reply(request, error.status, error.message);
      }
      // Only the error's own words: never what the person typed or where they sent it from.
      console.error("The form couldn’t be saved.", error instanceof Error ? error.message : "");
      return reply(request, 503, "We couldn’t save that just now. Try again in a few minutes.");
    }
  },

  async scheduled(_controller, env): Promise<void> {
    await env.DB.prepare(FORGET_OLD).run();
  },
} satisfies ExportedHandler<Env>;
