import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { WarehousePreview, WorkbookReading, WorkbookSaved, type Workbook } from "@dipper/contracts";
import { afterEach, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { stringify } from "yaml";
import { rejectionOf } from "../../../../../scripts/test/rejection.ts";
import { findPerson } from "../../access/access.ts";
import { ACCESS } from "../../test/client-repo.ts";
import { draftsRepo, type DraftsRepo } from "../../test/drafts-repo.ts";
import { fakeCube } from "../../test/fake-cube.ts";
import { answer } from "../../test/result.ts";
import { calculate, impactOf, valueAt, type Reader } from "./calculate.ts";
import { assess, evaluate } from "./dependencies.ts";
import { changesByItself } from "./formula-cells.ts";

// Each new result here loads the whole engine, which takes a second on an idle machine.
setDefaultTimeout(30_000);

const fake = fakeCube();

afterEach(() => {
  setSystemTime();
});

const reader = (name: string, signal?: AbortSignal): Reader => ({
  person: findPerson(ACCESS, `${name}@acme.com`),
  ...(signal === undefined ? {} : { signal }),
});

const EMPTY: Workbook = {
  version: 1,
  revision: 1,
  sheets: [{ id: "plan", name: "Plan", kind: "sheet", cells: {} }],
};

const li = reader("li");
const sam = reader("sam");

/** Every book here has the same sheets and names, and differs in what they hold. */
function plan(price: number, range: string, formula = "=unit_price*2"): Workbook {
  return {
    version: 1,
    revision: 1,
    sheets: [
      {
        kind: "sheet",
        id: "plan",
        name: "Plan",
        cells: { A1: { value: price }, A2: { value: price + 1 }, B1: { formula } },
      },
    ],
    ranges: [{ id: "price", name: "unit_price", sheetId: "plan", range, protected: false }],
  };
}

test("a result with the time in it is worked out again each time", async () => {
  // The engine reads the last one as a call too, after a tab whose name holds a quote.
  for (const formula of ["=today ()", `='a"b'!A1+NOW()&"x"`]) {
    const book = plan(1, "A1", formula);
    book.sheets.push({ kind: "sheet", id: "other", name: 'a"b', cells: { A1: { value: 1 } } });
    const first = await calculate(book, li);
    expect(first.errors).toEqual([]);
    expect(first.values["plan"]?.["B1"]).not.toBeNull();
    expect(await calculate(book, li)).not.toBe(first);
  }
});

test("only a formula that names the time or a random number may change by itself", () => {
  const changing = ["=NOW()", "=1+Today()", "=RAND()", "=@randbetween(1,2)", "=MAP(A1,RANDARRAY)"];
  // To the engine a quote inside brackets starts no text, so RAND is a call here.
  changing.push('=IFERROR([a"b],RAND())&"x"');
  const steady = ['="known"', "=unknown()", "=TODAY_1", "=A1"];
  const found = [...changing, ...steady].filter((f) => changesByItself(plan(1, "A1", f)));
  expect(found).toEqual(changing);
});

test("a circular reference is refused each time", async () => {
  for (const person of [li, sam]) {
    expect(await rejectionOf(calculate(plan(1, "B1"), person))).toMatchObject({
      code: "invalid_input",
      message: "Circular reference in Plan!B1. Check the formulas before calculating again.",
    });
  }
});

/** A sheet whose B1 fills B1:B3, and a protected total that reads only the cells B1 fills. */
function spilling(cells: Workbook["sheets"][number]["cells"]): Workbook {
  const book = plan(1, "D1");
  book.sheets = [
    {
      kind: "sheet",
      id: "plan",
      name: "Plan",
      cells: {
        A1: { value: 1 },
        B1: { formula: "=SEQUENCE(3)*A1" },
        C1: { formula: "=B2*10" },
        D1: { formula: "=B1+1" },
        ...cells,
      },
    },
  ];
  book.ranges = ["C1", "D1"].map((at) => ({
    id: at.toLowerCase(),
    name: `total_${at.toLowerCase()}_`,
    sheetId: "plan",
    range: at,
    protected: true,
  }));
  return book;
}

test("the cells a formula fills beside its own have results", async () => {
  const [before, after] = [spilling({}), spilling({ A1: { value: 2 }, B3: { format: "0.0" } })];
  const [first, last] = [await calculate(before, li), await calculate(after, li)];
  const [sheet] = after.sheets;
  expect(["B1", "B2", "B3", "B4"].map((at) => valueAt(last, sheet, at))).toEqual([2, 4, 6, null]);
  expect(impactOf(before, after, first, last).changes).toContainEqual({
    sheet: "Plan",
    address: "B3",
    before: 3,
    after: 6,
  });
});

test("a change reaches a protected range through the cells a formula fills", async () => {
  const guarded = async (cells: Workbook["sheets"][number]["cells"]) => {
    const [before, after] = [spilling({}), spilling(cells)];
    return assess(await evaluate(li, before), await evaluate(li, after)).names;
  };
  expect(await guarded({ A1: { value: 2 } })).toEqual(["total_c1_", "total_d1_"]);
  // A value in the way leaves the formula with an error, which total_d1_ reads from B1 alone.
  expect(await guarded({ B3: { value: 9 } })).toEqual(["total_c1_", "total_d1_"]);
  expect(await guarded({ B4: { value: 9 } })).toEqual([]);
});

test("a formula that is true or false gives a true or false result", async () => {
  const { values } = await calculate(plan(1, "A1", "=AND(A1=1,A2=2)"), li);
  expect(values).toEqual({ plan: { B1: true } });
});

test("one person's calculations take turns, and one they abandon frees its place", async () => {
  const running = new AbortController();
  const waiting = new AbortController();
  const first = rejectionOf(calculate(plan(101, "A1"), reader("omar", running.signal)));
  const second = rejectionOf(calculate(plan(102, "A1"), reader("omar", waiting.signal)));
  const third = calculate(plan(103, "A1"), reader("omar"));
  waiting.abort();
  expect(await second).toMatchObject({ code: "upstream" });
  running.abort();
  expect(await first).toMatchObject({ code: "upstream" });
  expect((await third).values).toEqual({ plan: { B1: 206 } });
});

const app = "plan";
const CHANNELS = {
  layout: "flat",
  dataset: { measures: ["orders.count"], dimensions: ["orders.channel"] },
};

/** Cube's rows for one person, whose own policy decides how many orders there are. */
const orders = (count: number) => ({
  annotation: {
    measures: { "orders.count": { type: "number", title: "Orders" } },
    dimensions: { "orders.channel": { type: "string", title: "Channel" } },
    timeDimensions: {},
  },
  data: [{ "orders.channel": "web", "orders.count": String(count) }],
});

/** A client repo with a spreadsheet that doubles the orders on its warehouse tab. */
async function planOnWarehouse(): Promise<DraftsRepo> {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.channel", kind: "dimension", type: "string" },
  ]);
  const repo = await draftsRepo(fake.cube);
  await mkdir(join(repo.repoDir, "apps", app));
  const shared = { owner: "li@acme.com", access: { visibility: "workspace" } };
  await writeFile(
    join(repo.repoDir, "apps", app, "app.yaml"),
    stringify({ ...shared, id: app, title: "Plan", layout: [], workbook: EMPTY }),
  );
  fake.replies.push(orders(1), orders(1));
  const { preview } = answer(
    WarehousePreview,
    await repo.run("li@acme.com", "app.workbook.preview", { app, revision: 1, source: CHANNELS }),
  );
  const ops = [
    { op: "addWarehouse", sheetId: "actuals", name: "Actuals", source: CHANNELS, preview },
    { op: "setCells", sheetId: "plan", cells: { A1: { formula: "=Actuals!B2*2" } } },
  ];
  answer(
    WorkbookSaved,
    await repo.run("li@acme.com", "app.workbook.edit", { app, revision: 1, ops }),
  );
  return repo;
}

const COUNTS = { sam: 100, ana: 7 };

test.each([[["sam", "ana"] as const], [["ana", "sam"] as const]])(
  "people with different access to a warehouse tab each get their own result, in the order %j",
  async (names) => {
    const repo = await planOnWarehouse();
    const input = { app, sheetId: "plan", range: "A1", revision: 2 };
    // Only each person's first read asks Cube. A second one would show a result of the other's.
    fake.replies.push(...names.map((name) => orders(COUNTS[name])));
    for (const name of [...names, ...names]) {
      const reading = answer(
        WorkbookReading,
        await repo.run(`${name}@acme.com`, "app.workbook.read", input),
      );
      expect(reading.cells).toEqual([
        { address: "A1", cell: { formula: "=Actuals!B2*2" }, result: COUNTS[name] * 2 },
      ]);
    }
  },
);
