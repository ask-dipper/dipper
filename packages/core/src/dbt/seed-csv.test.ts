import { describe, expect, it } from "bun:test";
import { readSeedCsv, summaryOf } from "./seed-csv.ts";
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
