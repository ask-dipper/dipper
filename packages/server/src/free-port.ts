// Finds a port for a developer's web server, so a second `pnpm web`, such as one in another
// worktree, starts beside the first instead of failing.
import { createServer } from "node:net";

/** Whether nothing on this machine listens on the port. */
async function isFree(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", (error) => {
      if ("code" in error && error.code === "EADDRINUSE") {
        resolve(false);
      } else {
        reject(error);
      }
    });
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => {
        resolve(true);
      });
    });
  });
}

/** The port written in the URL, or its scheme's default. */
export function webPort(url: URL): number {
  return url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
}

/** The address, moved to the first free port at or after its own. */
export async function onFreePort(webUrl: string): Promise<string> {
  const url = new URL(webUrl);
  for (let port = webPort(url); port <= 65_535; port += 1) {
    if (await isFree(port)) {
      url.port = String(port);
      return url.origin;
    }
  }
  throw new Error(`No free web server port from ${String(webPort(url))} to 65535.`);
}
