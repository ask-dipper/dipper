import { describe, expect, it } from "bun:test";
import { CommandError } from "../errors.ts";
import { PASTE_CAP, parseCsv, readSeedCsv, summaryOf } from "./seed-csv.ts";

const messageOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof CommandError) {
      return error.message;
    }
    throw error;
  }
  return "";
};

describe("parseCsv", () => {
  it("reads quoted values with commas, escaped quotes, and line breaks", () => {
    const text = 'name,note\n"Smith, Jo","said ""hi"""\n"two\nlines",plain\n';
    expect(parseCsv(text)).toEqual([
      ["name", "note"],
      ["Smith, Jo", 'said "hi"'],
      ["two\nlines", "plain"],
    ]);
  });

  it("reads CRLF line endings, an empty last value, and a missing last line break", () => {
    expect(parseCsv("a,b\r\n1,\r\n2,x")).toEqual([
      ["a", "b"],
      ["1", ""],
      ["2", "x"],
    ]);
  });

  it("skips a byte order mark and blank lines at the end", () => {
    expect(parseCsv("\uFEFFa\n1\n\n\n")).toEqual([["a"], ["1"]]);
  });

  it("refuses an unclosed quote and text after a closing quote", () => {
    expect(messageOf(() => parseCsv('a\n"open'))).toContain("never closes");
    expect(messageOf(() => parseCsv('a,b\n"x"y,1'))).toContain("row 2");
  });
});

const COLUMNS = ["region", "share"];

describe("readSeedCsv", () => {
  it("writes the table back with LF line endings and one line break at the end", () => {
    const table = readSeedCsv('region,share\r\n"North, East",0.4\r\n"say ""x""",0.6\r\n\r\n', {
      columns: COLUMNS,
      cap: PASTE_CAP,
    });
    expect(table.text).toBe('region,share\n"North, East",0.4\n"say ""x""",0.6\n');
    expect(table.rows).toEqual([
      ["North, East", "0.4"],
      ['say "x"', "0.6"],
    ]);
  });

  it("refuses a header that doesn't match the columns in order", () => {
    const message = messageOf(() =>
      readSeedCsv("share,region\n1,a\n", { columns: COLUMNS, cap: PASTE_CAP }),
    );
    expect(message).toContain("share, region");
    expect(message).toContain("region, share");
  });

  it("refuses a header name that isn't a plain snake_case column name, or comes twice", () => {
    expect(
      messageOf(() => readSeedCsv("Region,share\na,1\n", { columns: COLUMNS, cap: PASTE_CAP })),
    ).toContain("Region");
    expect(
      messageOf(() =>
        readSeedCsv("region,region\na,1\n", { columns: ["region", "region"], cap: PASTE_CAP }),
      ),
    ).toContain("more than once: region");
  });

  it("refuses a row with the wrong number of values, naming it", () => {
    expect(
      messageOf(() => readSeedCsv("region,share\na,1\nb\n", { columns: COLUMNS, cap: PASTE_CAP })),
    ).toContain("Row 3 has 1 value");
  });

  it("refuses a table with no rows, and text over the cap", () => {
    expect(
      messageOf(() => readSeedCsv("region,share\n", { columns: COLUMNS, cap: PASTE_CAP })),
    ).toContain("no rows");
    const long = `region,share\n${"a,1\n".repeat(10)}`;
    expect(messageOf(() => readSeedCsv(long, { columns: COLUMNS, cap: 20 }))).toContain(
      "over 20 characters",
    );
  });
});

describe("summaryOf", () => {
  it("gives the header, the first ten rows, and the counts", () => {
    const rows = Array.from({ length: 12 }, (_, at) => [String(at), "x"]);
    expect(summaryOf({ header: ["n", "x"], rows })).toEqual({
      header: ["n", "x"],
      firstRows: rows.slice(0, 10),
      rows: 12,
      columns: 2,
    });
  });
});
