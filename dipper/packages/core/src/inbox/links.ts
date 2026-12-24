/** Links stay in the message. Rendering one never asks the destination for a preview. */
export function safeLink(url: string): boolean {
  if (/[\s\\]/u.test(url)) {
    return false;
  }
  if (url.startsWith("/")) {
    return !url.startsWith("//");
  }
  const parsed = URL.parse(url);
  return Boolean(
    parsed &&
    (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    !parsed.username &&
    !parsed.password,
  );
}

interface Part {
  readonly text: string;
  readonly address?: boolean;
  readonly href?: string;
}

// Only link page paths at a word boundary. Avoid treating division, file paths and
// the second slash of a protocol-relative address as links.
const addresses =
  /(?<![^\s([<"'“‘])(?:https?:\/\/|\/(?:inbox|apps|hubs|metrics|alerts|data-health|data|settings|chat|routines)(?=[/?#\s.,!):;]|$))[^\s<>"“”‘’]*/giu;

function destination(word: string): string {
  let balance = 0;
  for (const char of word) {
    if (char === "(") {
      balance++;
    } else if (char === ")") {
      balance--;
    }
  }
  let end = word.length;
  while (end > 0) {
    const last = word.charAt(end - 1);
    if (last === ")" && balance < 0) {
      balance++;
    } else if (!/[.,:;!?'…\]}]/u.test(last)) {
      break;
    }
    end--;
  }
  return word.slice(0, end);
}

/** Even a rejected URL is one piece of text. A handle in its path isn't a person to invite. */
export function messageParts(text: string): Part[] {
  const parts: Part[] = [];
  let from = 0;
  for (const match of text.matchAll(addresses)) {
    const url = destination(match[0]);
    if (match.index > from) {
      parts.push({ text: text.slice(from, match.index) });
    }
    parts.push({ text: url, address: true, ...(safeLink(url) ? { href: url } : {}) });
    from = match.index + url.length;
  }
  if (from < text.length) {
    parts.push({ text: text.slice(from) });
  }
  return parts;
}
