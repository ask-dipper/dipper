// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readKept, storedChoice, writeKept } from "./stored.ts";

const KEY = "dipper.mode";
const choice = storedChoice(KEY, ["light", "dark", "system"], "system");

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("what the browser keeps", () => {
  it("reads back what it kept", () => {
    expect(readKept(KEY)).toBeNull();
    expect(writeKept(KEY, "dark")).toBe(true);
    expect(readKept(KEY)).toBe("dark");
    expect(choice.read()).toBe("dark");
  });

  it("treats a stored value it doesn't know as the fallback", () => {
    window.localStorage.setItem(KEY, "sepia");
    expect(choice.read()).toBe("system");
  });

  it("reads the fallback and keeps nothing when the browser blocks storage", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("Storage is blocked.");
    });
    expect(readKept(KEY)).toBeNull();
    expect(choice.read()).toBe("system");
    expect(writeKept(KEY, "dark")).toBe(false);
    expect(choice.write("dark")).toBe(false);
  });
});
