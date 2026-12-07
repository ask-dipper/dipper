import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, test, vi } from "vitest";
import { viewHtml } from "./view.ts";

vi.mock("node:fs/promises", () => ({ readFile: vi.fn() }));

test("reads the prebuilt view, retrying after a read failure and caching success", async () => {
  const html = "<html>Dipper view</html>";
  vi.mocked(readFile).mockRejectedValueOnce(new Error("not built yet")).mockResolvedValueOnce(html);
  const read = viewHtml();

  await expect(read()).rejects.toThrow("not built yet");
  await expect(Promise.all([read(), read()])).resolves.toEqual([html, html]);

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
