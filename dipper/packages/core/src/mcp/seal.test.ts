import { expect, it } from "bun:test";
import { sealWith } from "./seal.ts";

const ROW = { server: "helpdesk", owner: "sam@acme.com", kind: "tokens" } as const;

it("opens only with the same secret, for the same person, server, and kind", () => {
  const { seal, open } = sealWith("one secret");
  const sealed = seal(ROW, "token");
  expect(sealed).not.toContain("token");
  expect(open(ROW, sealed)).toBe("token");
  expect(seal(ROW, "token")).not.toBe(sealed);
  expect(sealWith("another secret").open(ROW, sealed)).toBeUndefined();
  expect(open({ ...ROW, owner: "maya@acme.com" }, sealed)).toBeUndefined();
  expect(open({ ...ROW, server: "gmail" }, sealed)).toBeUndefined();
  expect(open(ROW, sealed.slice(0, 10))).toBeUndefined();
});
