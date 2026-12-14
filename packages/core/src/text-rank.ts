// Match a question against a short title and longer prose, giving title words more weight.
const common = new Set(
  "about after and are before can could did does explain for from has have how into more our please see show that the their them there these this was what when where which why with would you your".split(
    " ",
  ),
);
export function words(text: string): Set<string> {
  const all = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(
    all
      .filter((word) => !common.has(word))
      .map((word) => (word.length > 4 ? word.replace(/s$/u, "") : word)),
  );
}
export function textRank(title: string, text: string, terms: Set<string>): number {
  const names = words(title);
  const body = words(text);
  let total = 0;
  for (const word of terms) {
    if (names.has(word)) {
      total += 3;
    } else if (body.has(word)) {
      total += 1;
    }
  }
  return total;
}
