/**
 * Replaces every email address, given the shapes of its "@domain" and of one character before the
 * "@". Searches from each @. Starting a greedy address match at every character of a long
 * identifier made a failed search quadratic. Never reuses text from an earlier address.
 */
export function replaceEmails(
  text: string,
  { domain, local }: { readonly domain: RegExp; readonly local: RegExp },
  replace: (email: string) => string,
): string {
  let end = 0;
  let replaced = "";
  for (const match of text.matchAll(domain)) {
    let start = match.index;
    while (start > end && local.test(text.charAt(start - 1))) {
      start -= 1;
    }
    if (start === match.index) {
      continue;
    }
    replaced += text.slice(end, start);
    end = match.index + match[0].length;
    replaced += replace(text.slice(start, end));
  }
  return end === 0 ? text : replaced + text.slice(end);
}
