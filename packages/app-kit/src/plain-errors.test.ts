import { expect, it } from "bun:test";
import { plainError } from "./plain-errors.ts";

it("puts React's common codes in plain words, and leaves every other message alone", () => {
  const minified = (code: number) =>
    new Error(
      `Minified React error #${String(code)}; visit https://react.dev/errors/${String(code)}?args[]=x for the full message.`,
    );
  for (const code of [31, 130, 185, 300, 301, 310, 482]) {
    expect(plainError(minified(code))).toStartWith("The component ");
  }
  expect(plainError(minified(418))).toContain("#418");
  expect(plainError(new Error("No rows"))).toBe("No rows");
  expect(plainError("just text")).toBe("just text");
});
