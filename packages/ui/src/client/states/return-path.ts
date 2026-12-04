// Where a sign-in returns to, whether it works or fails: the page the person is on, with its
// inputs, which live in the URL. A failed one shows its reason there, on the sign-in page. Only a
// path on this site is ever a return target, so a crafted link can't send someone to another site.

const HOME = "/";

/**
 * `target` when it is a path on this site, else the home page. Refuses other sites written as
 * "https://…", "//host", or "/\host", and anything a browser would resolve off this origin.
 */
export function sameSitePath(target: string, origin: string = window.location.origin): string {
  if (!target.startsWith("/") || /^\/[/\\]/.test(target) || /[\\\n\r\t]/.test(target)) {
    return HOME;
  }
  if (!URL.canParse(target, origin)) {
    return HOME;
  }
  const url = new URL(target, origin);
  return url.origin === origin ? url.pathname + url.search + url.hash : HOME;
}

/** What Better Auth adds to the address when a sign-in fails. */
const SIGN_IN_ERRORS = ["error", "error_description"];

/**
 * This page's path, inputs, and hash, such as the metric the Metrics page shows, without the error
 * a failed sign-in added. A sign-in returns here whether it works or fails, and Better Auth adds
 * the failure's `error` to the query, before the hash, so it never sits in the hash. Dropping it
 * here keeps errors from piling up over retries: Google's failures add one more each time.
 */
export function returnPath(): string {
  const url = new URL(window.location.href);
  for (const name of SIGN_IN_ERRORS) {
    url.searchParams.delete(name);
  }
  return sameSitePath(url.pathname + url.search + url.hash);
}
