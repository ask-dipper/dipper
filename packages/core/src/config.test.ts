// The web addresses readConfig accepts: the listener may use HTTP on this machine, and the public
// address people and MCP clients reach is HTTPS only (concept/hosting.md).
import { describe, expect, it } from "bun:test";
import {
  aiNetworkOf,
  aiServerKey,
  pickerIsOn,
  readConfig,
  readWorkerCount,
  readWorkerEnv,
  serverAddresses,
  toolEnv,
} from "./config.ts";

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

describe("DIPPER_READ_WORKERS", () => {
  const GB = 1024 ** 3;
  const config = { auth: { secret: "s", databaseUrl: "postgres://db" } };
  const roomy = { cores: 4, memory: 16 * GB };

  it.each([
    { cores: 1, gb: 16, workers: 0 },
    { cores: 2, gb: 16, workers: 1 },
    { cores: 3, gb: 16, workers: 1 },
    { cores: 4, gb: 16, workers: 2 },
    { cores: 7, gb: 16, workers: 2 },
    { cores: 8, gb: 16, workers: 3 },
    { cores: 64, gb: 64, workers: 3 },
    { cores: 8, gb: 3, workers: 1 },
    { cores: 1, gb: 3, workers: 0 },
  ])("is $workers when unset, with $cores cores and $gb GB", ({ cores, gb, workers }) => {
    expect(readWorkerCount(config, {}, { cores, memory: gb * GB })).toBe(workers);
  });

  it("chooses the number itself, and none is an answer too", () => {
    expect(readWorkerCount(config, { DIPPER_READ_WORKERS: "8" }, roomy)).toBe(8);
    expect(readWorkerCount(config, { DIPPER_READ_WORKERS: "0" }, roomy)).toBe(0);
    expect(readWorkerCount(config, { DIPPER_READ_WORKERS: "" }, roomy)).toBe(2);
  });

  it("changes nothing without a database, whose stores live on the main thread", () => {
    expect(readWorkerCount({}, { DIPPER_READ_WORKERS: "4" }, roomy)).toBe(0);
  });

  it.each(["9", "-1", "2.5", "two"])("rejects %s at startup", (value) => {
    expect(() => readWorkerCount(config, { DIPPER_READ_WORKERS: value }, roomy)).toThrow(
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
