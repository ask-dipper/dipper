import { Writable } from "node:stream";
import { expect, test } from "bun:test";
import { writePieces } from "./out-file.ts";

test("a source that breaks isn't reported as a failure to write to stdout", async () => {
  const lost = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" });
  async function* pieces() {
    yield "id\n";
    await Promise.reject(lost);
  }
  const stdout = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const written = writePieces(pieces(), { path: "-", type: "text/csv", stdout });
  expect(await written.catch((error: unknown) => error)).toBe(lost);
});
