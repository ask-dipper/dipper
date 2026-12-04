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
  expect(readFile).toHaveBeenCalledWith(new URL("../../dist/view.html", import.meta.url), "utf8");
});
