import { expect, test, vi } from "bun:test";
import { PAGE_SIZE } from "../cube/download.ts";
import * as binding from "../native/file.ts";
import { fullPageHeader } from "./native-csv.ts";

test("a short time series still fills missing buckets even if Cube reports a larger total", async () => {
  let count = PAGE_SIZE - 1;
  const total = PAGE_SIZE * 2;
  const readHeader = vi.fn(() => ({ annotation: "{}", count, total }));
  const addon = vi
    .spyOn(binding, "nativeBinding")
    .mockReturnValue({ readHeader, readTable: () => undefined, renderCsv: () => undefined });
  try {
    expect(await fullPageHeader(Buffer.alloc(512 * 1024))).toBeUndefined();
    expect(readHeader).not.toHaveBeenCalled();
    const bytes = Buffer.alloc(PAGE_SIZE * 150);
    expect(await fullPageHeader(bytes)).toBeUndefined();
    count = PAGE_SIZE;
    expect(await fullPageHeader(bytes)).toEqual({ annotation: {}, total });
  } finally {
    addon.mockRestore();
  }
});
