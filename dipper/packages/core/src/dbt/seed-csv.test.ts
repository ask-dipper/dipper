import { describe, expect, it } from "bun:test";
import { prepareSeedCsv } from "./csv-preview.ts";
import { readSeedCsv, summaryOf } from "./seed-csv.ts";
import { compareCsv } from "./seed-diff.ts";
import { editSeedRow } from "./seed-row.ts";

describe("header-only empty seeds", () => {
  it("accepts a header-only CSV with zero data rows and rejects blank headers", () => {
    const table = readSeedCsv("tag\n", { columns: ["tag"], cap: 1000 });
    expect(table).toEqual({ header: ["tag"], rows: [], text: "tag\n" });
    expect(summaryOf(table)).toEqual({ header: ["tag"], firstRows: [], rows: 0, columns: 1 });
    expect(() => readSeedCsv("\n", { columns: ["tag"], cap: 1000 })).toThrow(/no header row/i);
  });

  it("lets dbt.seed.edit add the first row and refuses update cleanly", () => {
    const base = {
      seed: "exchange_tags",
      description: "Order tags that denote exchanges.",
      csv: "tag\n",
      columns: [{ name: "tag", type: "varchar", description: "Tag value.", pii: false }],
    };
    const added = editSeedRow(
      base,
      {
        kind: "add",
        values: { tag: "exchange" },
        identity: ["tag"],
      },
      false,
    );
    expect(added.csv).toBe("tag\nexchange\n");
    expect(() =>
      editSeedRow(
        base,
        {
          kind: "update",
          match: { tag: "exchange" },
          values: { tag: "return" },
        },
        false,
      ),
    ).toThrow(/No row matches/i);
  });
});

describe("large seed drafts", () => {
  const input = {
    columns: ["tag", "description"],
    cap: 2_000_000,
  };
  const rows = '1,"A ""quoted""\nvalue"\r\n'.repeat(7000);

  it("normalizes all records and includes only the first ten in the draft", () => {
    const csv = `\uFEFF"tag",description\r\n${rows}2,tail\r\n\n`;
    const planned = prepareSeedCsv(csv, input);
    const original = readSeedCsv(csv, input);
    expect(planned.text).toBe(original.text);
    expect(planned.summary).toEqual(summaryOf(original));
  });

  it("keeps header, width, size and syntax refusals beyond the sample", () => {
    const csv = `tag,description\n${rows}`;
    expect(() => prepareSeedCsv(csv, { ...input, cap: 1000 })).toThrow(/characters/u);
    expect(() => prepareSeedCsv(`tag,tag\n${rows}`, input)).toThrow(/more than once/u);
    expect(() => prepareSeedCsv(`tag,other\n${rows}`, input)).toThrow(/columns names/u);
    expect(() => prepareSeedCsv(`${csv}missing`, input)).toThrow(/Row 7002/u);
    expect(() => prepareSeedCsv(`${csv}"bad`, input)).toThrow(/never closes/u);
  });
});

it("counts duplicate records and compares by name if the seed columns were reordered", async () => {
  const common = 'a,"same, value"\r\n'.repeat(10000);
  const columns = ["id", "label"];
  const before = `id,label\n${common}b,old\nc,old\n`;
  const after = prepareSeedCsv(`id,label\n${common}b,new\nd,added\n`, { columns, cap: 2_000_000 });
  expect((await compareCsv(before, after)).rows).toEqual({
    added: 2,
    removed: 2,
    changed: 0,
    byKey: false,
  });
  expect((await compareCsv(before, after, ["id"])).rows).toEqual({
    added: 1,
    removed: 1,
    changed: 1,
    byKey: true,
  });
  const reordered = `label,id\n${'"same, value",a\n'.repeat(10000)}old,b\nadded,d\n`;
  expect((await compareCsv(reordered, after, ["id"])).rows).toEqual({
    added: 0,
    removed: 0,
    changed: 1,
    byKey: true,
  });
});

it("compares just the shared columns when a large seed changes shape", async () => {
  const before = `\uFEFFregion,old,id\r\n${'"s,outh",dropped,1\r\n'.repeat(8000)}east,x,2\r\neast,x,3\r\n`;
  const after = prepareSeedCsv(
    `id,new,region\n${'1,added,"s,outh"\n'.repeat(8000)}2,x,north\n4,x,east\n`,
    {
      columns: ["id", "new", "region"],
      cap: 2_000_000,
    },
  );
  expect(await compareCsv(before, after, ["id"])).toMatchObject({
    before: { header: ["region", "old", "id"], rows: 8002 },
    rows: { added: 1, removed: 1, changed: 1, byKey: true },
  });
  expect((await compareCsv(before, after, ["id", "new"])).rows).toEqual({
    added: 2,
    removed: 2,
    changed: 0,
    byKey: false,
  });
});

describe("a row edit in a large attached seed", () => {
  const prefix = `key,region,note\n${'other,west,"🧶, ""blue""\nquoted"\n'.repeat(6000)}`;
  const draft = {
    seed: "areas",
    description: "Regions and delivery notes.",
    columns: ["key", "region", "note"].map((name) => ({
      name,
      description: name,
      type: "varchar",
      pii: name === "note",
    })),
    csv: `\uFEFF${prefix.replaceAll("\n", "\r\n")}last,east,"tail, 1"\r\nlast,west,private\r\n`,
    key: ["key", "region"],
  };
  const match = { key: "last", region: "east" };
  const update = (values: Record<string, string>) =>
    editSeedRow(draft, { kind: "update", match, values }, false);

  it("updates just the exact record after multiline Unicode fields and masks both summaries", () => {
    const changed = update({ note: 'new, "quoted"\nline' });
    const before = prefix.replaceAll('blue""\n', 'blue""\r\n');
    expect(changed.csv).toBe(`${before}last,east,"new, ""quoted""\nline"\nlast,west,private\n`);
    expect(changed.before).toEqual({ note: "[personal data]" });
    expect(changed.after).toEqual({ note: "[personal data]" });
    const added = editSeedRow(
      draft,
      {
        kind: "add",
        values: { region: "south", note: "new", key: "last" },
      },
      true,
    );
    expect(added.csv.endsWith("last,west,private\nlast,south,new\n")).toBe(true);
  });

  it("counts every match, excludes just the edited record and preserves identity checks", () => {
    const editBy = (cells: Record<string, string>) =>
      editSeedRow(draft, { kind: "update", match: cells, values: { note: "new" } }, false);
    expect(() => editBy({ key: "other" })).toThrow(/6000 rows match/);
    expect(() => editBy({ key: "missing" })).toThrow(/No row matches/);
    expect(() => editBy({ note: "private" })).toThrow(/personal-data access/);
    expect(() => update({ region: "west" })).toThrow(/already exists.*\[personal data\]/);
    expect(() => update({ key: "" })).toThrow(/nonempty/);
  });
});
