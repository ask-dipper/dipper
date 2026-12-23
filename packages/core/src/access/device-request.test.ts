import { describe, expect, it } from "bun:test";
import { deviceScope, readDeviceScope } from "./device-request.ts";

describe("a device request's scope", () => {
  it("carries the access asked for and the computer's name", () => {
    for (const scope of ["read", "write"] as const) {
      const text = deviceScope({ scope, machine: "Sam’s laptop" });
      expect(text.split(" ")).toHaveLength(2);
      expect(readDeviceScope(text)).toEqual({ scope, machine: "Sam’s laptop" });
      expect(readDeviceScope(deviceScope({ scope }))).toEqual({ scope });
    }
  });

  it("keeps a name to one short line of plain text", () => {
    const machine = `one\n\u202Etwo\u0000  ${"x".repeat(100)}`;
    const read = readDeviceScope(deviceScope({ scope: "read", machine }));
    expect(read?.machine).toStartWith("one two x");
    expect(read?.machine).toHaveLength(64);
    expect(readDeviceScope(deviceScope({ scope: "read", machine: " \n " }))).toEqual({
      scope: "read",
    });
  });

  it("refuses anything the CLI doesn't write", () => {
    for (const text of [
      undefined,
      null,
      "",
      "admin",
      "read write",
      "write machine:",
      "write machine:%",
      "write machine:a%0Ab",
      "write machine:a machine:b",
      ` write`,
    ]) {
      expect(readDeviceScope(text)).toBeUndefined();
    }
  });
});
