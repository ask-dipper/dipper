import { describe, expect, it } from "bun:test";
import { quotedName, textLiteral } from "./sql-text.ts";

describe("SQL names and text", () => {
  it("quotes a name, doubling a double quote inside it", () => {
    expect(quotedName("orders")).toBe('"orders"');
    expect(quotedName('odd"name')).toBe('"odd""name"');
  });

  it("writes text as a literal, doubling a single quote inside it", () => {
    expect(textLiteral("2026-01-01")).toBe("'2026-01-01'");
    expect(textLiteral("o'reilly' or 1=1 --")).toBe("'o''reilly'' or 1=1 --'");
  });
});
