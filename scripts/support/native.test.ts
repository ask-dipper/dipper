import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { messages, packet } from "./native.ts";
import { rejectionOf } from "../test/rejection.ts";

test("Chrome native messages preserve UTF-8 across arbitrary pipe boundaries", async () => {
  const pipe = new PassThrough();
  const a = packet({ a: "£ 🪿" }),
    b = packet({ b: true });
  pipe.write(a.subarray(0, 2));
  pipe.write(a.subarray(2, 6));
  pipe.end(Buffer.concat([a.subarray(6), b]));
  const records: unknown[] = [];
  await messages(pipe, (entry) => {
    records.push(entry);
  });
  expect(records).toEqual([{ a: "£ 🪿" }, { b: true }]);
});
test("rejects malformed or partial frames without emitting private details", async () => {
  for (const data of [
    Buffer.from([0, 0, 0, 65]),
    Buffer.from([5, 0, 0, 0, 98]),
    Buffer.from([1, 0, 0, 0, 120]),
  ]) {
    const pipe = new PassThrough();
    pipe.end(data);
    expect(
      await rejectionOf(
        messages(pipe, () => {
          throw new Error("unexpected delivery");
        }),
      ),
    ).toMatchObject({ message: "Invalid native message." });
  }
});
