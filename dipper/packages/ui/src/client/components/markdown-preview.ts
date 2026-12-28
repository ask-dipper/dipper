// Markdown in the one or two lines of a list, where a "#" or "**" would show as it is typed.
import { titled } from "./markdown.tsx";

/** What each mark leaves behind, in order: an image and a link keep their words. */
const MARKS: readonly (readonly [RegExp, string])[] = [
  [/<!--[\s\S]*?-->/gu, ""],
  [/!?\[([^\]]*)\]\([^)]*\)/gu, "$1"],
  [/^\s*(?:`{3}|~{3}).*$/gmu, ""],
  [/^\s*(?:[-*_]\s*){3,}$/gmu, ""],
  [/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gmu, ""],
  [/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/gu, "$2"],
  [/(?<![\w*])([*_])(?=\S)(.+?)(?<=\S)\1(?![\w*])/gu, "$2"],
  [/`([^`]+)`/gu, "$1"],
];

const plain = (text: string): string =>
  MARKS.reduce((left, [mark, kept]) => left.replaceAll(mark, kept), text)
    .replaceAll(/\s+/gu, " ")
    .trim();

/** The text's own heading when it starts with one, or else its words without the marks. */
export function markdownPreview(text: string): string {
  const { title } = titled(text, undefined);
  return plain(title ?? text);
}
