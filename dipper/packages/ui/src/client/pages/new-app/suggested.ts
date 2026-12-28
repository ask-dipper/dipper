// Which templates the New app page shows as someone types what they want to make.
import type { TemplateSummary } from "@dipper/core/browser";

/** Words that say nothing about which template fits. */
const FILLER = new Set(["the", "and", "for", "with", "that", "how", "our", "app", "want", "make"]);

const textOf = ({ title, description, about, kind }: TemplateSummary): string =>
  [title, description, about, kind].join(" ").toLowerCase();

/** The templates that share words with what the person typed, closest first, or all when none do. */
export function suggested(
  templates: readonly TemplateSummary[],
  words: string,
): readonly TemplateSummary[] {
  const typed = words
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !FILLER.has(word));
  const fits = templates
    .map((template) => {
      const text = textOf(template);
      return { template, score: typed.filter((word) => text.includes(word)).length };
    })
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .map(({ template }) => template);
  return fits.length > 0 ? fits : templates;
}
