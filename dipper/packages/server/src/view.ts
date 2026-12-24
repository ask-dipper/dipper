import { readFile } from "node:fs/promises";

const VIEW = new URL("../../ui/dist/view.html", import.meta.url);

/** Reads the standalone HTML built by Vite, without loading the build tools on the server. */
export function viewHtml(): () => Promise<string> {
  let html: Promise<string> | undefined;
  return async () => {
    html ??= readFile(VIEW, "utf8").catch((error: unknown) => {
      html = undefined;
      throw error;
    });
    return html;
  };
}
