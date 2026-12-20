// The server can validate a CSV while retaining just the sample a chat or
// draft can show. The spreadsheet's browser parser stays independent of Node.
import Type from "typebox";
import { Compile } from "typebox/compile";
import { nativeBinding } from "../native/file.ts";
import {
  mustBeNamed,
  parseCsv,
  readSeedCsv,
  SEED_FILE_CAP,
  SEED_PREVIEW_ROWS,
  summaryOf,
  type Summary,
  type Table,
} from "./seed-csv.ts";

const scan = Type.Function([Type.String(), Type.Integer()], Type.Unknown());
const binding = Compile(
  Type.Object({
    previewCsv: scan,
    prepareSeed: scan,
    compareSeeds: Type.Function(
      [Type.String(), Type.String(), Type.Integer(), Type.Unknown()],
      Type.Unknown(),
    ),
  }),
);
const row = Type.Array(Type.String());
const previewSchema = Compile(
  Type.Object({
    header: row,
    firstRows: Type.Array(row),
    rows: Type.Integer({ minimum: 0 }),
  }),
);
const seed = Compile(Type.Object({ summary: Type.Unknown(), text: Type.String() }));

function scanner(text: string) {
  // Loading the addon costs more than reading a short paste.
  if (text.length < 128 * 1024 || !text.isWellFormed()) {
    return undefined;
  }
  const addon = nativeBinding();
  return binding.Check(addon) ? addon : undefined;
}

function summary(result: unknown, limit: number): Summary | undefined {
  if (!previewSchema.Check(result) || result.firstRows.length !== Math.min(limit, result.rows)) {
    return undefined;
  }
  const { header, firstRows, rows } = result;
  return { header, firstRows, rows, columns: header.length };
}

export function previewCsv(text: string, limit = SEED_PREVIEW_ROWS): Summary {
  const preview = summary(scanner(text)?.previewCsv(text, limit), limit);
  if (preview) {
    return preview;
  }
  const table = parseCsv(text);
  const header = table[0] ?? [];
  return {
    header,
    columns: header.length,
    rows: Math.max(0, table.length - 1),
    firstRows: table.slice(1, limit + 1),
  };
}

export interface PreparedSeed {
  readonly text: string;
  readonly summary: Summary;
  /** The fallback already read these rows. Keep them for a possible comparison. */
  readonly parsed?: Table;
}

/** The native writer requires a uniform width. All other inputs use the same
 * validation and precise row errors as editing a single seed row. */
export function prepareSeedCsv(
  text: string,
  options: Parameters<typeof readSeedCsv>[1],
): PreparedSeed {
  const result =
    text.length <= options.cap ? scanner(text)?.prepareSeed(text, SEED_PREVIEW_ROWS) : undefined;
  if (seed.Check(result)) {
    const sample = summary(result.summary, SEED_PREVIEW_ROWS);
    if (sample && sample.columns > 0 && sample.header.join(",") === options.columns.join(",")) {
      mustBeNamed(sample.header);
      return { text: result.text, summary: sample };
    }
  }
  const parsed = readSeedCsv(text, options);
  return { text: parsed.text, summary: summaryOf(parsed), parsed };
}

const count = Type.Integer({ minimum: 0 });
const difference = Compile(
  Type.Object({ before: Type.Unknown(), added: count, removed: count, changed: count }),
);

interface Difference {
  readonly before: Summary;
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
}

/** Only compare by position when the old and new headers match exactly.
 * Changes to the set or order of columns use the shared-column comparison. */
export async function compareMatchingCsv(
  source: string,
  after: PreparedSeed,
  key?: readonly string[],
): Promise<Difference | undefined> {
  const indices = key?.map((name) => after.summary.header.indexOf(name));
  if (
    source.length > SEED_FILE_CAP ||
    indices?.includes(-1) === true ||
    !after.text.isWellFormed()
  ) {
    return undefined;
  }
  const result = await scanner(source)?.compareSeeds(
    source,
    after.text,
    SEED_PREVIEW_ROWS,
    indices,
  );
  if (!difference.Check(result)) {
    return undefined;
  }
  const before = summary(result.before, SEED_PREVIEW_ROWS);
  const { added, removed, changed } = result;
  return before && { before, added, removed, changed };
}
