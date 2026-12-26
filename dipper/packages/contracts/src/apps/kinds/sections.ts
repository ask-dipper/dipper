// The named sections of a scatter plot (concept/apps.md#sections): its reference lines cut the
// plot into columns and rows, and a name sits on any section where a column meets a row. Browser
// code reads this too, so nothing here reaches a Node module.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { THEME_COLORS, Title } from "./parts.ts";
import { MOST_REFERENCE_LINES, type ScatterReferenceLines } from "./reference-lines.ts";

/** Lines on one axis leave one more part than there are lines. */
const MOST_PARTS = MOST_REFERENCE_LINES + 1;

const place = (description: string) =>
  Type.Optional(Type.Integer({ minimum: 1, maximum: MOST_PARTS, description }));

const Section = Type.Object(
  {
    x: place(
      "Which column, counted from the left: 1 is left of the first x line, 2 is right of it. Left out, 1.",
    ),
    y: place(
      "Which row, counted from the bottom: 1 is below the lowest y line, 2 is above it. Left out, 1.",
    ),
    label: Title,
    color: Type.Optional(
      Type.Enum(THEME_COLORS, {
        description: "One of the theme's colors, which tints the section. Left out, no tint.",
      }),
    ),
  },
  strict,
);
export type Section = Static<typeof Section>;

export const Sections = Type.Array(Section, {
  minItems: 1,
  maxItems: MOST_PARTS ** 2,
  description:
    "Names for the sections its reference_lines cut the plot into, each with how many points it holds. One line on each axis makes a 2x2, such as [{ x: 1, y: 2, label: Rising }, { x: 2, y: 2, label: Stars }, { x: 2, y: 1, label: Slow, color: warning }], and more lines make more sections. Name any of them and leave the rest out. A point on a line belongs to the section right of it or above it. Needs reference_lines.",
});

type AxisLines = Readonly<Partial<Record<"x" | "y", readonly unknown[]>>>;

/** Where a section is: its column from the left and its row from the bottom, each from 1. */
export const sectionPlace = ({
  x = 1,
  y = 1,
}: Pick<Section, "x" | "y">): { readonly x: number; readonly y: number } => ({ x, y });

/** Whether the lines make a section there. */
export function hasSection(
  lines: AxisLines | undefined,
  section: Pick<Section, "x" | "y">,
): boolean {
  const { x, y } = sectionPlace(section);
  return x <= (lines?.x?.length ?? 0) + 1 && y <= (lines?.y?.length ?? 0) + 1;
}

interface Plot {
  readonly id: string;
  readonly reference_lines?: ScatterReferenceLines | undefined;
  readonly sections?: readonly Section[] | undefined;
}

/** Sections with no lines to make them, past the lines there are, or named twice. */
export function sectionProblems({ id, reference_lines: lines, sections }: Plot): string[] {
  if (sections === undefined) {
    return [];
  }
  if (lines === undefined) {
    return [`${id} names sections, which its reference lines make. Set reference_lines too.`];
  }
  const taken = new Set<string>();
  return sections.flatMap((section) => {
    const { x, y } = sectionPlace(section);
    const at = `x ${String(x)}, y ${String(y)}`;
    if (!hasSection(lines, section)) {
      const columns = String((lines.x?.length ?? 0) + 1);
      const rows = String((lines.y?.length ?? 0) + 1);
      return [
        `${id} names section ${section.label} at ${at}, but its reference lines make ${columns} across and ${rows} up.`,
      ];
    }
    if (taken.has(at)) {
      return [`${id} names the section at ${at} more than once.`];
    }
    taken.add(at);
    return [];
  });
}
