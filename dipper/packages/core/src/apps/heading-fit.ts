// Which of a table's column headings the page cuts short (concept/apps.md#column-widths-and-wrapping).
// Only a column with its own width cuts its heading, to the same room on a page of any size: the
// others fit theirs, and the table scrolls. app.check opens no page, so the heading is measured
// here from its letters' widths.
import { COLUMN_WIDTH, headingRoom, type CellsAt } from "@dipper/contracts";

/** The headings' size on the page: --theme-size-body in the web app's tokens.css. */
const HEADING_PX = 14;

/**
 * How wide the page's font, Plus Jakarta Sans at the headings' weight of 500, draws each character
 * from space to ~, in thousandths of the text's size. The digits are all one width, as every table
 * lines them up (styles.css). To remeasure after a font change, set a table heading to 1,000px
 * with white-space: pre and measure each character alone, in order from U+0020 through U+007E.
 */
const ASCII = [
  173, 312, 429, 832, 646, 998, 754, 267, 323, 323, 499, 624, 299, 532, 317, 455, 600, 600, 600,
  600, 600, 600, 600, 600, 600, 600, 317, 337, 624, 624, 624, 527, 928, 672, 692, 779, 741, 606,
  583, 817, 735, 264, 386, 662, 535, 855, 738, 878, 645, 878, 648, 646, 522, 706, 667, 996, 618,
  635, 580, 349, 455, 349, 624, 620, 362, 575, 669, 603, 669, 614, 397, 659, 580, 237, 237, 558,
  237, 913, 580, 654, 669, 669, 350, 511, 396, 580, 533, 826, 511, 553, 460, 344, 332, 344, 624,
];

const letters = new Intl.Segmenter("en", { granularity: "grapheme" });
const FULL_WIDTH = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Allow a few pixels for pairs of letters that the browser draws closer together. */
const SLACK_PX = 4;

/**
 * Warn on the smaller estimate and suggest the larger. Some browsers round each letter to a
 * pixel. For characters outside the measured set allow half to one full em, not the width of
 * the narrowest letter: the proposed fix must leave space for symbols such as Δ and € too.
 */
function headingPx(text: string): { narrow: number; wide: number } {
  let exact = 0;
  let rounded = 0;
  let unknown = 0;
  for (const { segment } of letters.segment(text.trim().replaceAll(/\s+/gu, " "))) {
    // An accented letter takes the width of its base. Count a joined emoji only once.
    const code = segment.normalize("NFD").codePointAt(0) ?? 0;
    const units = FULL_WIDTH.test(segment) ? 1000 : ASCII[code - 32];
    if (units === undefined) {
      unknown += HEADING_PX;
      continue;
    }
    const px = (units * HEADING_PX) / 1000;
    exact += px;
    rounded += Math.round(px);
  }
  return {
    narrow: Math.min(exact, rounded) + unknown / 2,
    wide: Math.max(exact, rounded) + unknown,
  };
}

/** Look up the width by exact column name, just as the table does. */
export function cutHeading(
  cells: CellsAt<unknown> | undefined,
  name: string,
  label: string,
): string | undefined {
  const width = cells !== undefined && Object.hasOwn(cells, name) ? cells[name]?.width : undefined;
  if (width === undefined) {
    return undefined;
  }
  const room = headingRoom(width);
  const { narrow, wide } = headingPx(label);
  if (narrow <= room + SLACK_PX) {
    return undefined;
  }
  const fits = Math.ceil(wide + SLACK_PX) + width - room;
  const fix =
    fits > COLUMN_WIDTH.max
      ? "Remove the width in cells"
      : `Try ${String(fits)}px, remove the width in cells,`;
  return `${name}: ${String(width)}px may cut off “${label}”. ${fix} or shorten the heading in labels.`;
}
