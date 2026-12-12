import { describe, expect, it } from "bun:test";
import { imageType } from "./shrink-image.ts";

describe("imageType", () => {
  it("takes every image type a message may carry", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) {
      expect(imageType(type)).toBe<string>(type);
    }
  });

  it("refuses any other file", () => {
    expect(imageType("image/svg+xml")).toBeUndefined();
    expect(imageType("application/pdf")).toBeUndefined();
    expect(imageType("")).toBeUndefined();
  });
});
