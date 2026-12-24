// Opens a page in the person's browser. Failing is fine: the CLI has already printed the address.
import { spawn } from "node:child_process";
import type { ClientSettings } from "@dipper/core";

function openerFor(url: string): readonly [string, string[]] {
  if (process.platform === "win32") {
    // `start` would read an & in the address as a second command.
    return ["rundll32", ["url.dll,FileProtocolHandler", url]];
  }
  return [process.platform === "darwin" ? "open" : "xdg-open", [url]];
}

export function openPage(url: string, { programEnv }: ClientSettings): void {
  const [program, args] = openerFor(url);
  const opened = spawn(program, args, { stdio: "ignore", detached: true, env: { ...programEnv } });
  opened.once("error", () => {
    opened.unref();
  });
  opened.unref();
}
