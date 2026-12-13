import { chmod, link, mkdtempDisposable, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { pickerIsOn, readConfig, readTestStack, serverAddresses, toolEnv } from "./config.ts";

const ENV = {
  DIPPER_REPO: "fixtures/client",
  DIPPER_CUBE_URL: "http://localhost:4000/cubejs-api/v1/",
  DIPPER_CUBE_SECRET: "test",
  DIPPER_WEB_URL: "http://127.0.0.1:5173/",
};

describe("readConfig", () => {
  it("reads every setting and trims the URLs' trailing slashes", () => {
    expect(readConfig(ENV)).toEqual({
      repoDir: "fixtures/client",
      cube: { apiUrl: "http://localhost:4000/cubejs-api/v1", secret: "test" },
      webUrl: "http://127.0.0.1:5173",
      warehouse: { kind: "duckdb" },
    });
  });

  it.each(["DIPPER_WEB_URL", "DIPPER_PUBLIC_URL"])(
    "keeps %s safe for sign-in links, tokens and page captures",
    (name) => {
      for (const url of [
        "http://app.example.test",
        "http://localhost.example.test",
        "http://192.0.2.5:5173",
        "https://name:private-fixture@app.example.test",
        "https://app.example.test/redirect",
        "https://app.example.test?token=private-fixture",
        "https://app.example.test/#private-fixture",
        "https://app.example.test\\private-fixture",
        "file:///private-fixture",
      ]) {
        const read = () => readConfig({ ...ENV, [name]: url });
        expect(read).toThrow(name);
        expect(read).not.toThrow(/private-fixture/);
      }
    },
  );

  it("keeps local HTTP origins and normalizes the hosted HTTPS origin", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const local = `http://${host}:5173`;
      const config = readConfig({
        ...ENV,
        DIPPER_WEB_URL: local,
        DIPPER_PUBLIC_URL: "https://APP.example.test:443/",
      });
      expect(serverAddresses(config)).toEqual(["https://app.example.test", local]);
      expect(pickerIsOn(config)).toBe(false);
    }
  });

  it("reads what warehouse.get says of the warehouse from Cube's own settings, by name only", () => {
    const env = {
      ...ENV,
      CUBEJS_DB_TYPE: " Snowflake ",
      CUBEJS_DB_NAME: "DIPPER_SAMPLE_SHOP",
      CUBEJS_DB_SNOWFLAKE_ACCOUNT: "ab12345.us-east-1",
      CUBEJS_DB_SNOWFLAKE_ROLE: "READER",
      CUBEJS_DB_SNOWFLAKE_WAREHOUSE: "COMPUTE",
      CUBEJS_DB_USER: "SERVICE",
      CUBEJS_DB_PASS: "test-only",
      CUBEJS_DB_HOST: "db.internal",
      CUBEJS_DB_SNOWFLAKE_PRIVATE_KEY: "test-key",
    };
    expect(readConfig(env).warehouse).toEqual({
      kind: "snowflake",
      database: "DIPPER_SAMPLE_SHOP",
    });
  });

  it("keeps addresses and invalid database names out of the warehouse details", () => {
    for (const name of ["postgres://user:pw@host/db", "db.internal:5432", "a b", ""]) {
      const env = { ...ENV, CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: name };
      expect(readConfig(env).warehouse).toEqual({ kind: "snowflake" });
    }
  });

  it.each([
    { type: " Snowflake ", extensions: "", kind: "snowflake" },
    { type: "duckdb", extensions: "httpfs, ducklake", kind: "ducklake" },
    { type: "duckdb", extensions: "", kind: "duckdb" },
    { type: "bigquery", extensions: "", kind: "bigquery" },
    { type: "invalid/type", extensions: "", kind: "duckdb" },
    { type: "invalid/type", extensions: "ducklake", kind: "ducklake" },
  ])("reports $kind for Cube's $type setting and selects its SQL", ({ type, extensions, kind }) => {
    const config = readConfig({
      ...ENV,
      CUBEJS_DB_TYPE: type,
      CUBEJS_DB_DUCKDB_EXTENSIONS: extensions,
    });
    expect(config.warehouse).toEqual({ kind });
    expect(config.cube).toEqual({
      apiUrl: "http://localhost:4000/cubejs-api/v1",
      secret: "test",
      ...(kind === "snowflake" ? { warehouse: "snowflake" } : {}),
    });
  });

  it("reads the outbound proxy web.read uses, and leaves it out when unset", () => {
    expect(readConfig(ENV)).not.toHaveProperty("outboundProxyUrl");
    expect(
      readConfig({ ...ENV, DIPPER_OUTBOUND_PROXY_URL: "http://127.0.0.1:4750/" }).outboundProxyUrl,
    ).toBe("http://127.0.0.1:4750");
    expect(() => readConfig({ ...ENV, DIPPER_OUTBOUND_PROXY_URL: "socks5://x" })).toThrow(
      "DIPPER_OUTBOUND_PROXY_URL isn't an http or https URL",
    );
  });

  it("reads where Pipelines' release notes are for toolkit.get, and leaves it out when unset", () => {
    const env = { ...ENV, DIPPER_PIPELINES_CHANGELOG: "/srv/pipelines/CHANGELOG.md" };
    expect(readConfig(env).pipelinesChangelog).toBe("/srv/pipelines/CHANGELOG.md");
    expect(readConfig({ ...ENV, DIPPER_PIPELINES_CHANGELOG: "" })).not.toHaveProperty(
      "pipelinesChangelog",
    );
  });

  it("only enables sample Data health when asked and Dagster is not connected", () => {
    expect(readConfig(ENV)).not.toHaveProperty("sampleDataHealth");
    const demo = { ...ENV, DIPPER_SAMPLE_DATA_HEALTH: "1" };
    expect(readConfig(demo)).toHaveProperty("sampleDataHealth", true);
    expect(readConfig({ ...demo, DIPPER_DAGSTER_URL: "http://localhost:3000" })).not.toHaveProperty(
      "sampleDataHealth",
    );
  });

  it("reads Dagster's address for load.*, and leaves it out when unset", () => {
    expect(readConfig(ENV)).not.toHaveProperty("dagsterUrl");
    expect(readConfig({ ...ENV, DIPPER_DAGSTER_URL: "http://127.0.0.1:3001/" }).dagsterUrl).toBe(
      "http://127.0.0.1:3001",
    );
    expect(() => readConfig({ ...ENV, DIPPER_DAGSTER_URL: "dagster:3000" })).toThrow(
      "DIPPER_DAGSTER_URL isn't an http or https URL",
    );
  });

  it("names every missing or empty setting instead of using a default", () => {
    expect(() => readConfig({ DIPPER_REPO: "x", DIPPER_CUBE_SECRET: "" })).toThrow(
      "Set DIPPER_CUBE_URL, DIPPER_CUBE_SECRET.",
    );
  });

  it("reads the agent's data folder and Pi login file, and leaves each out when unset", () => {
    const env = {
      ...ENV,
      DIPPER_DATA_DIR: "/home/me/.dipper/acme",
      DIPPER_PI_AUTH_FILE: "/home/me/.pi/agent/auth.json",
    };
    expect(readConfig(env)).toMatchObject({
      dataDir: "/home/me/.dipper/acme",
      piAuthFile: "/home/me/.pi/agent/auth.json",
    });
    expect(readConfig({ ...ENV, DIPPER_DATA_DIR: "" })).not.toHaveProperty("dataDir");
    expect(readConfig(ENV)).not.toHaveProperty("piAuthFile");
  });

  it("does not use a personal Pi account for a public or remote server", () => {
    const local = { ...ENV, DIPPER_PI_AUTH_FILE: "/local/pi.json", DIPPER_ULTRAFAST: "1" };
    for (const address of [
      { DIPPER_PUBLIC_URL: "https://app.example.test" },
      { DIPPER_WEB_URL: "https://app.example.test" },
    ]) {
      const settings = readConfig({ ...local, ...address });
      expect(settings.piAuthFile).toBeUndefined();
      expect(settings.ultrafast).toBeUndefined();
    }
    expect(readConfig(local).piAuthFile).toBe("/local/pi.json");
    expect(readConfig(local, { development: false }).piAuthFile).toBeUndefined();
    expect(readConfig({ ...local, DIPPER_WEB_URL: "" }).piAuthFile).toBe("/local/pi.json");
  });

  it("offers Ultrafast only when DIPPER_ULTRAFAST is 1", () => {
    expect(readConfig({ ...ENV, DIPPER_ULTRAFAST: "1" })).toMatchObject({ ultrafast: true });
    expect(readConfig({ ...ENV, DIPPER_ULTRAFAST: "0" })).not.toHaveProperty("ultrafast");
    expect(readConfig(ENV)).not.toHaveProperty("ultrafast");
  });

  describe("sign-in", () => {
    const AUTH = {
      ...ENV,
      DIPPER_AUTH_SECRET: "a-secret-that-is-at-least-32-characters",
      DIPPER_AUTH_DATABASE_URL: "postgres://dipper:test@127.0.0.1:5432/auth",
      DIPPER_GOOGLE_CLIENT_ID: "google-id",
      DIPPER_GOOGLE_CLIENT_SECRET: "google-secret",
      DIPPER_POSTMARK_TOKEN: "postmark-token",
      DIPPER_EMAIL_FROM: "Dipper <sign-in@dipper.example>",
    };

    it("reads the secret, the database, Google's client, and Postmark's token", () => {
      expect(readConfig(AUTH).auth).toEqual({
        secret: "a-secret-that-is-at-least-32-characters",
        databaseUrl: "postgres://dipper:test@127.0.0.1:5432/auth",
        google: { clientId: "google-id", clientSecret: "google-secret" },
        email: { postmarkToken: "postmark-token", from: "Dipper <sign-in@dipper.example>" },
      });
    });

    it("reads the managed Postgres password only for the stack's own database", async () => {
      await using folder = await mkdtempDisposable(join(tmpdir(), "dipper-auth-db-"));
      const file = join(folder.path, "password");
      const url = "postgres://dipper@127.0.0.1:5435/dipper";
      const env = {
        ...AUTH,
        DIPPER_AUTH_DATABASE_URL: url,
        DIPPER_AUTH_DATABASE_PASSWORD_FILE: file,
      };
      expect(() => readConfig(env)).toThrow("pnpm stack");
      const value = "a".repeat(64);
      await writeFile(file, `${value}\n`, { mode: 0o600 });
      expect(readConfig(env).auth?.databaseUrl).toBe(
        `postgres://dipper:${value}@127.0.0.1:5435/dipper`,
      );
      expect(() =>
        readConfig({ ...env, DIPPER_AUTH_DATABASE_URL: "postgres://dipper@elsewhere:5435/dipper" }),
      ).toThrow("local");
      expect(() =>
        readConfig({ ...env, DIPPER_AUTH_DATABASE_URL: `${url}?host=elsewhere` }),
      ).toThrow("local");
      await symlink(file, `${file}.link`);
      expect(() =>
        readConfig({ ...env, DIPPER_AUTH_DATABASE_PASSWORD_FILE: `${file}.link` }),
      ).toThrow("pnpm stack");
      await chmod(file, 0o644);
      expect(() => readConfig(env)).toThrow("pnpm stack");
      await chmod(file, 0o600);
      await writeFile(file, "bad\n");
      expect(() => readConfig(env)).toThrow("pnpm stack");
      await writeFile(file, `${value}\n`);
      await link(file, `${file}.hard`);
      expect(() => readConfig(env)).toThrow("pnpm stack");
    });

    it("is off when no secret is set, so this machine uses the picker alone", () => {
      expect(readConfig(ENV)).not.toHaveProperty("auth");
      expect(readConfig({ ...AUTH, DIPPER_AUTH_SECRET: "" })).not.toHaveProperty("auth");
    });

    it("leaves out a way to sign in whose settings aren't set", () => {
      const { DIPPER_GOOGLE_CLIENT_ID: _, DIPPER_GOOGLE_CLIENT_SECRET: __, ...emailOnly } = AUTH;
      expect(readConfig(emailOnly).auth).not.toHaveProperty("google");
      const { DIPPER_POSTMARK_TOKEN: ___, DIPPER_EMAIL_FROM: ____, ...googleOnly } = AUTH;
      expect(readConfig(googleOnly).auth).not.toHaveProperty("email");
    });

    it("refuses a short secret, a missing database, and half of a pair", () => {
      expect(() => readConfig({ ...AUTH, DIPPER_AUTH_SECRET: "short" })).toThrow(
        "DIPPER_AUTH_SECRET needs at least 32 characters",
      );
      expect(() => readConfig({ ...AUTH, DIPPER_AUTH_DATABASE_URL: "" })).toThrow(
        "Set DIPPER_AUTH_DATABASE_URL whenever DIPPER_AUTH_SECRET is set",
      );
      expect(() => readConfig({ ...AUTH, DIPPER_GOOGLE_CLIENT_SECRET: "" })).toThrow(
        "Set DIPPER_GOOGLE_CLIENT_ID and DIPPER_GOOGLE_CLIENT_SECRET together",
      );
      expect(() => readConfig({ ...AUTH, DIPPER_EMAIL_FROM: "" })).toThrow(
        "Set DIPPER_POSTMARK_TOKEN and DIPPER_EMAIL_FROM together",
      );
    });

    it("refuses sign-in with no way to sign in", () => {
      expect(() =>
        readConfig({
          ...ENV,
          DIPPER_AUTH_SECRET: AUTH.DIPPER_AUTH_SECRET,
          DIPPER_AUTH_DATABASE_URL: AUTH.DIPPER_AUTH_DATABASE_URL,
        }),
      ).toThrow("Set Google's client or Postmark's token, so people have a way to sign in.");
    });
  });

  describe("decisions", () => {
    it("only opts in to opening command discovery with both a key and the explicit switch", () => {
      const optIn = { ...ENV, DIPPER_JEV_DISCOVERY: "1" };
      expect(readConfig(optIn).decisions).toBeUndefined();
      expect(readConfig({ ...optIn, DIPPER_TYPESAFE_API_KEY: "mock" }).decisions).toMatchObject({
        discovery: true,
      });
      expect(
        readConfig({ ...ENV, DIPPER_TYPESAFE_API_KEY: "mock", DIPPER_JEV_DISCOVERY: "0" })
          .decisions,
      ).not.toHaveProperty("discovery");
    });
    it("reads TypeSafe's key with the pinned Jev release, and leaves both out when unset", () => {
      expect(readConfig({ ...ENV, DIPPER_TYPESAFE_API_KEY: " made-up-key\n" }).decisions).toEqual({
        key: "made-up-key",
        model: "jev-1.14.0",
      });
      expect(readConfig({ ...ENV, DIPPER_JEV_MODEL: "jev-1.13.0" })).not.toHaveProperty(
        "decisions",
      );
    });

    it("asks the Jev release DIPPER_JEV_MODEL names", () => {
      const env = {
        ...ENV,
        DIPPER_TYPESAFE_API_KEY: "made-up-key",
        DIPPER_JEV_MODEL: "jev-1.13.0",
      };
      expect(readConfig(env).decisions?.model).toBe("jev-1.13.0");
    });
  });

  describe("feedback", () => {
    const FEEDBACK = {
      ...ENV,
      DIPPER_FEEDBACK_GITHUB_TOKEN: "github-token",
      DIPPER_FEEDBACK_GITHUB_REPO: "dipper/dipper",
    };

    it("reads the token and the repo, and leaves them out when unset", () => {
      expect(readConfig(FEEDBACK).feedback).toEqual({
        token: "github-token",
        repo: "dipper/dipper",
      });
      expect(readConfig(ENV)).not.toHaveProperty("feedback");
    });

    it("refuses half of the pair", () => {
      expect(() => readConfig({ ...FEEDBACK, DIPPER_FEEDBACK_GITHUB_REPO: "" })).toThrow(
        "Set DIPPER_FEEDBACK_GITHUB_TOKEN and DIPPER_FEEDBACK_GITHUB_REPO together",
      );
    });

    it("refuses a repo that isn't owner/name, without the token", () => {
      for (const repo of [
        "dipper",
        "https://github.com/dipper/dipper",
        "dipper/dipper/issues",
        "../..",
        "dipper/..",
      ]) {
        const read = () => readConfig({ ...FEEDBACK, DIPPER_FEEDBACK_GITHUB_REPO: repo });
        expect(read).toThrow("DIPPER_FEEDBACK_GITHUB_REPO isn't a GitHub repo as owner/name.");
        expect(read).not.toThrow("github-token");
      }
    });
  });
});

describe("serverAddresses", () => {
  it("lists the public address first, then the web server's, each once", () => {
    const web = "https://acme.dipper.app";
    const tunnel = "https://dipper.example.ts.net";
    expect(serverAddresses({})).toEqual([]);
    expect(serverAddresses({ webUrl: web })).toEqual([web]);
    expect(serverAddresses({ webUrl: web, publicUrl: tunnel })).toEqual([tunnel, web]);
    expect(serverAddresses({ webUrl: web, publicUrl: web })).toEqual([web]);
  });
});

describe("pickerIsOn", () => {
  const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
  const local = { repoDir: "fixtures/client", cube, webUrl: "http://127.0.0.1:5173" };

  it("is on only when the web server's address is this machine", () => {
    expect(pickerIsOn(local)).toBe(true);
    expect(pickerIsOn({ ...local, webUrl: "http://localhost:5173" })).toBe(true);
    expect(pickerIsOn({ ...local, webUrl: "https://acme.dipper.example" })).toBe(false);
    expect(pickerIsOn({ repoDir: "fixtures/client", cube })).toBe(false);
    expect(pickerIsOn({ ...local, publicUrl: "https://dipper.example.ts.net" })).toBe(false);
  });
});

describe("readTestStack", () => {
  it("requires the isolated runner even when a demo repo is configured", () => {
    expect(() => readTestStack({ DIPPER_REPO: "/demo" })).toThrow("pnpm test:stack");
  });
});

it("gives Docker alone its connection settings and no tool the server's credentials", () => {
  const base = { PATH: "/bin", HOME: "/home/test", TMPDIR: "/tmp", TZ: "America/New_York" };
  const docker = {
    DOCKER_CONTEXT: "test",
    DOCKER_CONFIG: "/home/test/.docker",
    DOCKER_TLS_VERIFY: "1",
    DOCKER_CERT_PATH: "/certs",
  };
  const env = {
    ...base,
    ...docker,
    DIPPER_AUTH_DATABASE_URL: "private",
    SECRET: "private",
    DIPPER_CUBE_SECRET: "private",
    CUBEJS_DB_PASS: "private",
    GITHUB_TOKEN: "private",
    GIT_DIR: "/another/repo",
    DOCKER_AUTH_CONFIG: "private",
  };
  expect(toolEnv("docker", env)).toEqual({ ...base, ...docker });
  expect(toolEnv("chromium", env)).toEqual(base);
  expect(toolEnv("git", env)).toEqual(base);
});
