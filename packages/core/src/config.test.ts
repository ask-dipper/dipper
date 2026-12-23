// The web addresses readConfig accepts: the listener may use HTTP on this machine, and the public
// address people and MCP clients reach is HTTPS only (concept/hosting.md).
import { describe, expect, it } from "bun:test";
import { pickerIsOn, readConfig, serverAddresses, toolEnv } from "./config.ts";

const BASE = { DIPPER_REPO: "/repo", DIPPER_CUBE_URL: "http://cube", DIPPER_CUBE_SECRET: "s" };
const LISTENER = "http://127.0.0.1:5173";

describe("DIPPER_PUBLIC_URL", () => {
  it.each(["https://acme.askdipper.com", "https://analytics.example.com:8443"])(
    "accepts the HTTPS origin %s in front of a loopback listener",
    (origin) => {
      const config = readConfig({ ...BASE, DIPPER_WEB_URL: LISTENER, DIPPER_PUBLIC_URL: origin });
      expect(config.publicUrl).toBe(origin);
      expect(serverAddresses(config)).toEqual([origin, LISTENER]);
      expect(pickerIsOn(config)).toBe(false);
    },
  );

  it.each([
    "http://acme.askdipper.com",
    "http://analytics.example.com:8080",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://[::1]:5173",
    "HTTP://127.0.0.1:5173",
  ])("rejects %s at startup, since only the listener may use HTTP", (origin) => {
    expect(() =>
      readConfig({ ...BASE, DIPPER_WEB_URL: LISTENER, DIPPER_PUBLIC_URL: origin }),
    ).toThrow("DIPPER_PUBLIC_URL must be an HTTPS origin");
  });

  it.each([
    "https://sam:secret@acme.askdipper.com",
    "https://acme.askdipper.com/workspace",
    "https://acme.askdipper.com?as=sam",
    "https://acme.askdipper.com#top",
    "acme.askdipper.com",
    "ftp://acme.askdipper.com",
  ])("rejects %s, which isn't a bare origin", (origin) => {
    expect(() =>
      readConfig({ ...BASE, DIPPER_WEB_URL: LISTENER, DIPPER_PUBLIC_URL: origin }),
    ).toThrow("DIPPER_PUBLIC_URL must be an HTTPS origin");
  });
});

describe("DIPPER_WEB_URL", () => {
  it.each([LISTENER, "http://localhost:5173", "http://[::1]:5173"])(
    "keeps HTTP for local development on %s, with the picker",
    (listener) => {
      const config = readConfig({ ...BASE, DIPPER_WEB_URL: listener });
      expect(config.webUrl).toBe(listener);
      expect(pickerIsOn(config)).toBe(true);
    },
  );

  it("still needs HTTPS anywhere but this machine", () => {
    expect(() => readConfig({ ...BASE, DIPPER_WEB_URL: "http://acme.askdipper.com" })).toThrow(
      "DIPPER_WEB_URL must be an HTTPS origin",
    );
    const config = readConfig({ ...BASE, DIPPER_WEB_URL: "https://acme.askdipper.com" });
    expect(pickerIsOn(config)).toBe(false);
  });
});

describe("toolEnv", () => {
  it.each(["git", "chromium", "docker"] as const)(
    "keeps stack/client.sh's settings for Node, and secrets, from %s",
    (tool) => {
      const env = {
        PATH: "/usr/bin",
        NODE_COMPILE_CACHE: "/home/dev/.dipper/cache/node",
        UV_THREADPOOL_SIZE: "16",
        DIPPER_CUBE_SECRET: "s",
      };
      expect(toolEnv(tool, env)).toEqual({ PATH: "/usr/bin" });
    },
  );
});
