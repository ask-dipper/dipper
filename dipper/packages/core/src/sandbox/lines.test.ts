// A run's output as lines, whatever pieces the pipe gives it in.
import { expect, it } from "bun:test";
import { Readable } from "node:stream";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { linesOf } from "./lines.ts";

async function linesIn(chunks: Iterable<Buffer>, longest = 100): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of linesOf(Readable.from(chunks), longest)) {
    lines.push(line);
  }
  return lines;
}

it("joins a line cut anywhere, even inside a character, and splits several in one piece", async () => {
  const bytes = Buffer.from("caf\u00e9\n\none\ntwo\nno newline");
  const each = [...bytes].map((byte) => Buffer.from([byte]));
  const lines = ["caf\u00e9", "", "one", "two"];
  expect(await linesIn([bytes])).toEqual(lines);
  expect(await linesIn(each)).toEqual(lines);
});

it("refuses a line over the limit, whose newline may never come", async () => {
  const piece = Buffer.from("x".repeat(60));
  expect((await rejectionOf(linesIn([piece, piece]))).message).toContain("it returned more than");
});

it("reads a long line in time that grows with its length alone", async () => {
  const piece = Buffer.alloc(1024, "x");
  function* long(): Generator<Buffer> {
    for (let at = 0; at < 8 * 1024; at += 1) {
      yield piece;
    }
    yield Buffer.from("\n");
  }
  const [line] = await linesIn(long(), 64 * 1024 * 1024);
  expect(line).toHaveLength(8 * 1024 * 1024);
});
