import { existsSync } from "node:fs";
import * as files from "node:fs/promises";
import { expect, test, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { viewHtml } from "./view.ts";

test("reads the prebuilt view, retrying after a read failure and caching success", async () => {
  const html = "<html>Dipper view</html>";
  const readFile = vi
    .spyOn(files, "readFile")
    .mockRejectedValueOnce(new Error("not built yet"))
    .mockResolvedValueOnce(html);
  const read = viewHtml();

  expect((await rejectionOf(read())).message).toMatch("not built yet");
  expect(await Promise.all([read(), read()])).toEqual([html, html]);

  expect(readFile).toHaveBeenCalledTimes(2);
  expect(readFile).toHaveBeenCalledWith(
    new URL("../../ui/dist/view.html", import.meta.url),
    "utf8",
  );
});

test("looks for the built view in the browser app's package", () => {
  // The view's source page sits beside the dist folder its build is written to.
  expect(existsSync(new URL("../../ui/view.html", import.meta.url))).toBe(true);
});
