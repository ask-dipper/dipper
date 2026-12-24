// The address of a hosted Dipper, as a person types it.
import { CallError } from "../io.ts";
import { isLoopback } from "./http.ts";

const BARE = /^[a-z0-9.[\]:-]+$/i;

/**
 * The address's origin, such as https://dipper.example. Takes an address without https:// and one
 * copied from the browser with a page's path. Plain HTTP is only for this machine, since every
 * request carries a sign-in.
 */
export function originOf(typed: string): string {
  const url = URL.parse(BARE.test(typed) && !typed.includes("://") ? withScheme(typed) : typed);
  if (url === null || !/^https?:$/.test(url.protocol) || url.hostname === "") {
    throw new CallError("invalid_input", `${typed} isn't a web address.`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new CallError("invalid_input", "Leave the user name and password out of the address.");
  }
  if (url.protocol === "http:" && !isLoopback(url)) {
    throw new CallError(
      "invalid_input",
      `${url.origin} isn't https. The CLI sends your sign-in only over https, except to this machine.`,
    );
  }
  return url.origin;
}

function withScheme(typed: string): string {
  const local = URL.parse(`http://${typed}`);
  return local !== null && isLoopback(local) ? local.href : `https://${typed}`;
}
