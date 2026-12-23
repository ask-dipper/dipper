// The base URL an admin gives an AI provider: what it may look like, and the origin its key is
// tied to.
import { CommandError } from "../errors.ts";
import { hostKind, hostOf, mayBePrivate, type AiNetwork } from "./network.ts";

function refuse(message: string): never {
  throw new CommandError("invalid_input", message);
}

/**
 * The address as Dipper keeps it, with no slash on the end. Throws for one that isn't a plain
 * http or https address. It says nothing of where the address leads: checkBaseUrl does.
 */
export function parseBaseUrl(text: string): string {
  const url = URL.parse(text.trim());
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return refuse("Enter a full web address, such as https://ai.acme.com/v1.");
  }
  if (url.username !== "" || url.password !== "") {
    return refuse("Leave the user name and password out of the address. The key has its own box.");
  }
  // An empty query or fragment leaves no trace on the URL, so look for the marks themselves.
  if (/[?#]/u.test(text)) {
    return refuse("Leave out everything from the ? or # in the address.");
  }
  return url.origin + url.pathname.replace(/\/+$/u, "");
}

/**
 * The address as Dipper keeps it, once its host is one Dipper may ask. A name that leads to a
 * private address passes here and is refused when Dipper connects, since a name's address can
 * change at any time (guarded-fetch.ts).
 */
export function checkBaseUrl(text: string, network: AiNetwork): string {
  const base = parseBaseUrl(text);
  const url = new URL(base);
  const host = hostOf(url);
  const kind = hostKind(host);
  const allowed = mayBePrivate(host, network);
  if (kind === "never") {
    return refuse(`Dipper never sends requests to ${host}.`);
  }
  if (kind === "private" && !allowed) {
    return refuse(
      `${host} is on a private network. Whoever hosts Dipper can allow it with DIPPER_AI_PRIVATE_HOSTS.`,
    );
  }
  if (url.protocol === "http:" && (!allowed || kind === "public")) {
    return refuse(
      "Use an https address, so the key and what people write can't be read on the way.",
    );
  }
  return base;
}

/** What a key is tied to: the scheme, host and port of a base URL. */
export function originOf(baseUrl: string): string {
  return new URL(baseUrl).origin;
}
