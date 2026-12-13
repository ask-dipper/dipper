import { expect, test } from "bun:test";
import { readSnapshot } from "./csv.ts";

const csv = (text: string) => new File([text], "Inputs.csv", { type: "text/csv" });

test("infers entire columns, preserving IDs, quoted delimiters, quotes, newlines and blank cells", async () => {
  const preview = await readSnapshot(
    csv(
      '\uFEFFid,Name,Rate,Amount,Active\r\n234,"A, B",5%,0,TRUE\r\n007,"""C""\nD",6.2%,-10.5,false\r\n019,E,,,true\r\n',
    ),
    50,
  );
  expect(preview.columns).toEqual(["Text", "Text", "Percent", "Number", "Boolean"]);
  expect(preview.rows).toHaveLength(3);
  expect(preview.cells).toMatchObject({
    A1: { text: "id", bold: true },
    A2: { text: "234" },
    A3: { text: "007" },
    B2: { text: "A, B" },
    B3: { text: '"C"\nD' },
    C2: { value: 0.05, format: "0%" },
    C3: { value: 0.062, format: "0.0%" },
    D2: { value: 0 },
    D3: { value: -10.5 },
    E2: { value: true },
    E3: { value: false },
  });
  expect(preview.cells["C4"]).toBeUndefined();
});
test("keeps formula-like text, long IDs and ambiguous values literal, including in headers", async () => {
  const preview = await readSnapshot(
    csv("=today(),b,c,d,e,f\n=2+3,+2,-A2,@X,12345678901234567890, 123"),
    100,
  );
  for (const cell of Object.values(preview.cells)) {
    expect(cell.formula).toBeUndefined();
    expect(cell.text).toBeDefined();
  }
  expect(preview.cells["A2"]?.text).toBe("=2+3");
  expect(preview.cells["E2"]?.text).toBe("12345678901234567890");
});

async function refusal(file: File, available: number) {
  const result = await readSnapshot(file, available).catch((error: unknown) => error);
  if (!(result instanceof Error)) {
    throw new Error("Expected this CSV to fail validation");
  }
  return result.message;
}

test("explains a bad row or invalid encoding before any import", async () => {
  for (const [value, problem] of [
    ["x,y\n1", /Row 2.*1.*2/u],
    ["x\n", /header.*row/u],
    ['a,b\nx,"y', /row 2.*closes/u],
    ['a\nab"c', /quote.*row 2/iu],
    ["a\n\u0000", /UTF-8/u],
    [`a\n${"x".repeat(8193)}`, /A2.*8,192/u],
  ] as const) {
    expect(await refusal(csv(value), 100)).toMatch(problem);
  }
  expect(await refusal(new File([new Uint8Array([255])], "bad.csv"), 100)).toMatch(/UTF-8/u);
});
test("bounds file and grid dimensions and counts only populated cells toward workbook space", async () => {
  for (const [value, problem] of [
    [`a\n${"x".repeat(500001)}`, /500 KB/u],
    [`a\n${"b\n".repeat(1000)}`, /1,000 rows/u],
    [`${"x,".repeat(52)}a\nb`, /52 columns/u],
    ["a,b\nc,d", /4 cells.*3/u],
  ] as const) {
    expect(await refusal(csv(value), 3)).toMatch(problem);
  }
  expect((await readSnapshot(csv("a,b\nc,"), 3)).cells).toHaveProperty("A2");
});
