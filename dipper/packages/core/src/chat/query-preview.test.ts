import { expect, test, vi } from "bun:test";
import * as native from "../native/file.ts";
import { queryPreview } from "./query-preview.ts";

function block(count: number, product: string): string {
  return JSON.stringify({
    result: {
      columns: [],
      rows: Array.from({ length: count }, (_, i) => ({ product, "orders.count": i })),
      truncated: false,
    },
  });
}

test("the compact history reader is for many narrow rows, not a few wide ones", () => {
  const scan = vi.fn(() => undefined);
  const library = vi.spyOn(native, "nativeBinding").mockReturnValue({ queryPreview: scan });
  try {
    for (const text of [block(400, "a".repeat(300)), block(3000, "étagère"), block(10, "a")]) {
      expect(queryPreview(text, 500)).toBe(text);
    }
    expect(scan).not.toHaveBeenCalled();
    const narrow = block(3000, "model");
    expect(narrow.length).toBeLessThan(256 * 1024);
    // A declined preview still falls back to the entire original block.
    expect(queryPreview(narrow, 500)).toBe(narrow);
    expect(scan).toHaveBeenCalledTimes(1);
  } finally {
    library.mockRestore();
  }
});
