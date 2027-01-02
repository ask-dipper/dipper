import { expect, it } from "bun:test";
import { bytesText } from "./bytes.ts";

it.each([
  [0, "0 bytes"],
  [999, "999 bytes"],
  [2048, "2 KB"],
  [1_640_000_000, "1.6 GB"],
  [40_900_000_000, "41 GB"],
  [999_999_999, "1 GB"],
  [2_500_000_000_000_000, "2,500 TB"],
])("writes %d bytes as %s", (bytes, text) => {
  expect(bytesText(bytes)).toBe(text);
});
