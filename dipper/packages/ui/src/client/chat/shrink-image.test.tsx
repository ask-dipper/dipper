import { expect, it } from "bun:test";
import { shrinkImage } from "./shrink-image.ts";

it("puts a large transparent image on white, since a JPEG would turn it black", async () => {
  const drawn: string[] = [];
  const context = {
    globalCompositeOperation: "source-over",
    fillStyle: "",
    drawImage: () => drawn.push("image"),
    fillRect() {
      drawn.push(`${this.globalCompositeOperation} ${this.fillStyle}`);
    },
  };
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    value: async () => Promise.resolve({ width: 100, height: 50, close: () => undefined }),
  });
  const encode = (done: (blob: Blob) => void, type: string): void => {
    drawn.push(type);
    done(new Blob([new Uint8Array(type === "image/png" ? 1_000_001 : 10)], { type }));
  };
  Object.defineProperties(HTMLCanvasElement.prototype, {
    getContext: { value: () => context },
    toBlob: { value: encode },
  });
  const large = new Blob([new Uint8Array(1_000_001)], { type: "image/png" });
  expect((await shrinkImage(large)).mimeType).toBe("image/jpeg");
  expect(drawn).toEqual(["image", "image/png", "destination-over #ffffff", "image/jpeg"]);
});
