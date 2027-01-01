import { expect, it, vi } from "bun:test";
import * as binding from "../native/file.ts";
import { failure } from "../test/command-error.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { loadEveryRow } from "./all-rows.ts";
import { nativeReader } from "./native-reader.ts";

const name = "orders.total";
const fake = fakeCube(({ members }) => {
  members.set("everyone", [{ kind: "measure", name, type: "number" }]);
});
const request = {
  query: { measures: [name] },
  groups: ["everyone"],
  modelGroups: async () => Promise.resolve(["everyone"]),
  timezone: "UTC",
};
const padding = "x".repeat(512 * 1024);

it("reads the first fixed-order SQL page in columns without losing nulls or rollup evidence", async () => {
  const source = cubeReply([{ [name]: "12.5" }, { [name]: null }], {
    measures: { [name]: "Total" },
  });
  fake.replies.push({ ...source, padding });
  const annotation = JSON.stringify(source["annotation"]);
  const readTable = vi.fn(() => ({
    annotation,
    count: 2,
    fields: [new Float64Array([12.5, Number.NaN])],
    usedRollup: true,
  }));
  const library = vi.spyOn(binding, "nativeBinding").mockReturnValue({
    readHeader: () => ({ annotation, count: 2 }),
    readTable,
    renderCsv: () => undefined,
  });
  const freshRows = { usedRollup: false };
  try {
    const result = await loadEveryRow({ ...fake.cube, freshRows }, request);
    expect(readTable).toHaveBeenCalledTimes(1);
    expect(result.rows).toEqual([{ [name]: 12.5 }, { [name]: null }]);
    expect(result.truncated).toBeFalse();
    expect(freshRows.usedRollup).toBeTrue();
    expect(fake.queries).toHaveLength(1);
    // The binding would receive U+FFFD in place of a lone surrogate, matching a different key.
    expect(
      nativeReader([{ name: "orders.\uD800", title: "Total", type: "number" }]),
    ).toBeUndefined();
  } finally {
    library.mockRestore();
  }
});

it("still records the rollup when an invalid first header rejects the page", async () => {
  fake.replies.push({ annotation: null, data: [], padding, usedPreAggregations: { daily: {} } });
  const library = vi.spyOn(binding, "nativeBinding").mockReturnValue({
    readHeader: () => ({ annotation: "null", count: 0 }),
    readTable: () => undefined,
    renderCsv: () => undefined,
  });
  const freshRows = { usedRollup: false };
  try {
    const error = await failure(loadEveryRow({ ...fake.cube, freshRows }, request));
    expect(error.message).toBe("Cube sent a reply Dipper can't read.");
    expect(freshRows.usedRollup).toBeTrue();
    expect(fake.queries).toHaveLength(1);
  } finally {
    library.mockRestore();
  }
});
