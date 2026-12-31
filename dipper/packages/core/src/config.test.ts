// The web addresses readConfig accepts: the listener may use HTTP on this machine, and the public
// address people and MCP clients reach is HTTPS only (concept/hosting.md).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  aiNetworkOf,
  aiServerKey,
  clientSettings,
  clockOf,
  pickerIsOn,
  readConfig,
  readWorkerCount,
  readWorkerEnv,
  serverAddresses,
  simClock,
  toolEnv,
} from "./config.ts";

const BASE = { DIPPER_REPO: "/repo", DIPPER_CUBE_URL: "http://cube", DIPPER_CUBE_SECRET: "s" };
const LISTENER = "http://127.0.0.1:5173";

describe("DIPPER_CLIENT_IP_HEADER", () => {
  it("is one header's name, in lowercase", () => {
    const read = (header: string) =>
      readConfig({ ...BASE, DIPPER_CLIENT_IP_HEADER: header }).clientIpHeader;
    expect(read("CF-Connecting-IP")).toBe("cf-connecting-ip");
    expect(read("")).toBeUndefined();
    expect(() => read("a, b")).toThrow("DIPPER_CLIENT_IP_HEADER");
  });
});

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

describe("clientSettings", () => {
  it("reads the CLI's own settings without needing a stack's", () => {
    const env = { HOME: "/home/sam", DISPLAY: ":0", DIPPER_TOKEN: "t", DIPPER_AUTH_SECRET: "s" };
    expect(clientSettings(env, "linux")).toEqual({
      configDir: "/home/sam/.config/dipper",
      token: "t",
      hasDisplay: true,
      programEnv: { HOME: "/home/sam", DISPLAY: ":0" },
    });
    const xdg = { HOME: "/home/sam", XDG_CONFIG_HOME: "/config", DIPPER_HOST_URL: "acme" };
    expect(clientSettings(xdg, "darwin")).toMatchObject({
      configDir: "/config/dipper",
      host: "acme",
      hasDisplay: true,
    });
  });

  it.each([{}, { DISPLAY: ":0", SSH_CONNECTION: "a" }, { DISPLAY: ":0", CI: "1" }])(
    "opens no browser where nobody would see it: %o",
    (env) => {
      expect(clientSettings({ HOME: "/home/sam", ...env }, "linux").hasDisplay).toBe(false);
    },
  );
});

describe("AI providers", () => {
  const PUBLIC_URL = { DIPPER_PUBLIC_URL: "https://acme.askdipper.com" };

  it("names the providers the server has a key for, and never a key", () => {
    const config = readConfig({
      ...BASE,
      OPENAI_API_KEY: "sk-one",
      ANTHROPIC_AUTH_TOKEN: "sk-two",
      GROQ_API_KEY: " ",
    });
    expect(config.aiServerKeys).toEqual(["openai", "anthropic"]);
    expect(JSON.stringify(config)).not.toContain("sk-");
    expect(readConfig(BASE)).not.toHaveProperty("aiServerKeys");
  });

  it("reads a server's key only as the API key pi-ai would send", () => {
    expect(aiServerKey("openai", { OPENAI_API_KEY: " sk-one " })).toBe("sk-one");
    expect(aiServerKey("anthropic", { ANTHROPIC_API_KEY: "sk-two" })).toBe("sk-two");
    expect(
      aiServerKey("anthropic", { ANTHROPIC_API_KEY: "sk-two", ANTHROPIC_AUTH_TOKEN: "token" }),
    ).toBeUndefined();
    expect(aiServerKey("acme", { ACME_API_KEY: "sk-three" })).toBeUndefined();
    expect(aiServerKey("openai", {})).toBeUndefined();
  });

  it("allows private addresses only in local development or by name", () => {
    expect(aiNetworkOf(readConfig(BASE))).toEqual({ privateHosts: [], local: true });
    const hosted = { privateHosts: [], local: false };
    expect(aiNetworkOf(readConfig(BASE, { development: false }))).toEqual(hosted);
    expect(aiNetworkOf(readConfig({ ...BASE, ...PUBLIC_URL }))).toEqual(hosted);
    expect(
      aiNetworkOf(
        readConfig({
          ...BASE,
          ...PUBLIC_URL,
          DIPPER_AI_PRIVATE_HOSTS: "ollama.internal, 10.0.0.8,,fd12::8",
        }),
      ),
    ).toEqual({ privateHosts: ["ollama.internal", "10.0.0.8", "fd12::8"], local: false });
  });

  it.each(["http://ollama.internal", "ollama.internal:11434", "10.0.0.0/8", "*.internal", "a b"])(
    "refuses %s as a private host",
    (host) => {
      expect(() => readConfig({ ...BASE, DIPPER_AI_PRIVATE_HOSTS: host })).toThrow(
        "DIPPER_AI_PRIVATE_HOSTS takes host names",
      );
    },
  );

  it.each([
    [undefined, undefined],
    ["", undefined],
    ["none", "none"],
    [" 50 ", 50],
    ["12.50", 12.5],
    ["0", 0],
  ] as const)("reads a host's limit of %s", (text, limit) => {
    expect(readConfig({ ...BASE, DIPPER_AI_HOST_LIMIT: text }).aiHostLimit).toBe(limit);
  });

  it.each(["-1", "$50", "50 USD", "1e9", "Infinity", "NaN", "unlimited", "1,000", "0x10"])(
    "refuses %s as the host's limit at startup",
    (text) => {
      expect(() => readConfig({ ...BASE, DIPPER_AI_HOST_LIMIT: text })).toThrow(
        "DIPPER_AI_HOST_LIMIT must be US dollars a month",
      );
    },
  );
});

it("uses the stack's database without sign-in too", () => {
  const databaseUrl = "postgres://dipper:local-dev-only@127.0.0.1:5432/dipper";
  const config = readConfig({ ...BASE, DIPPER_AUTH_DATABASE_URL: databaseUrl });
  expect(config).toMatchObject({ databaseUrl });
  expect(config.auth).toBeUndefined();
});

describe("DIPPER_READ_WORKERS", () => {
  const config = { databaseUrl: "postgres://db" };

  it("is how many workers answer reads, and none unless it is set", () => {
    expect(readWorkerCount(config, { DIPPER_READ_WORKERS: "8" })).toBe(8);
    expect(readWorkerCount(config, { DIPPER_READ_WORKERS: "0" })).toBe(0);
    expect(readWorkerCount(config, { DIPPER_READ_WORKERS: "" })).toBe(0);
    expect(readWorkerCount(config, {})).toBe(0);
  });

  it("changes nothing without a database, whose stores live on the main thread", () => {
    expect(readWorkerCount({}, { DIPPER_READ_WORKERS: "4" })).toBe(0);
  });

  it.each(["9", "-1", "2.5", "two"])("rejects %s at startup", (value) => {
    expect(() => readWorkerCount(config, { DIPPER_READ_WORKERS: value })).toThrow(
      "DIPPER_READ_WORKERS must be a whole number from 0 to 8.",
    );
  });

  it("gives a worker none of Dipper's own settings in its environment", () => {
    const env = {
      ...{ PATH: "/bin", HOME: "/home/dipper", PGSSLMODE: "require" },
      ...{ NODE_COMPILE_CACHE: "/cache", DIPPER_AUTH_SECRET: "x", CUBEJS_DB_PASS: "x" },
    };
    expect(Object.keys(readWorkerEnv(env)).toSorted()).toEqual([
      "HOME",
      "NODE_COMPILE_CACHE",
      "PATH",
      "PGSSLMODE",
    ]);
  });
});

describe("DIPPER_SIM_CLOCK_FILE", () => {
  it("reads an advancing ISO-8601 timestamp on a local stack without restarting", () => {
    const dir = mkdtempSync(join(tmpdir(), "dipper-sim-clock-"));
    try {
      const file = join(dir, "clock.txt");
      writeFileSync(file, "2026-04-15T14:00:00Z\n");
      const config = readConfig({
        ...BASE,
        DIPPER_WEB_URL: LISTENER,
        DIPPER_SIM_CLOCK_FILE: file,
      });
      expect(config.simClockFile).toBe(file);
      const clock = clockOf(config);
      expect(clock().toISOString()).toBe("2026-04-15T14:00:00.000Z");

      writeFileSync(file, "2026-05-02T09:30:00Z\n");
      expect(clock().toISOString()).toBe("2026-05-02T09:30:00.000Z");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns undefined from simClock when unset and fails loudly on bad timestamps", () => {
    const dir = mkdtempSync(join(tmpdir(), "dipper-sim-clock-"));
    try {
      expect(simClock(readConfig(BASE))).toBeUndefined();
      const file = join(dir, "bad.txt");
      writeFileSync(file, "2026-04-15");
      const clock = clockOf(readConfig({ ...BASE, DIPPER_SIM_CLOCK_FILE: file }));
      expect(() => clock()).toThrow("ISO-8601 timestamp");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses relative paths and non-local stacks", () => {
    expect(() => readConfig({ ...BASE, DIPPER_SIM_CLOCK_FILE: "clock.txt" })).toThrow(
      "absolute path",
    );
    expect(() =>
      readConfig({
        ...BASE,
        DIPPER_WEB_URL: LISTENER,
        DIPPER_PUBLIC_URL: "https://acme.askdipper.com",
        DIPPER_SIM_CLOCK_FILE: "/tmp/clock.txt",
      }),
    ).toThrow("local stack");
  });
});
