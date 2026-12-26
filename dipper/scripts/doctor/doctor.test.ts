// What `dipper host doctor` makes of a client's Dagster and containers.
import { describe, expect, test } from "bun:test";
import type { dagsterAsk } from "@dipper/core";
import { Value } from "typebox/value";
import { dagsterFindings, jobsStart } from "./dagster.ts";
import type { Finding } from "./finding.ts";
import { backup, containers, dagsterUrl, disk, updates, type Run } from "./machine.ts";
import { webFindings } from "./web.ts";

type Ask = ReturnType<typeof dagsterAsk>;
const NOW = 1_800_000_000;

interface Fake {
  /** The statuses each test job goes through, by code location. */
  readonly jobs?: Readonly<Record<string, readonly string[]>>;
  readonly runs?: readonly (readonly [job: string, status: string, hoursAgo: number])[];
  readonly stopped?: string;
  readonly broken?: string;
  /** How many looks it takes before the code locations have loaded. */
  readonly slow?: number;
}

/** A Dagster with two code locations, and a clock that moves only when the doctor waits. */
function dagster({ jobs = {}, runs = [], stopped, broken, slow = 0 }: Fake) {
  let now = NOW * 1000;
  let looks = 0;
  const canceled: string[] = [];
  const launched: string[] = [];
  const names = ["ingestion", "transformations"];
  const seen = new Map<string, number>();
  const reply = (query: string, variables: unknown): unknown => {
    if (query.includes("launchRun")) {
      const location = names.find((name) => JSON.stringify(variables).includes(name)) ?? "";
      launched.push(location);
      return { launchRun: { __typename: "LaunchRunSuccess", run: { runId: location } } };
    }
    if (query.includes("terminateRun")) {
      canceled.push(names.find((name) => JSON.stringify(variables).includes(name)) ?? "");
      return { terminateRun: { __typename: "TerminateRunSuccess" } };
    }
    if (query.includes("DoctorActive")) {
      const active = runs.filter(([, status]) => status === "STARTED");
      return { runsOrError: { results: active.map(([jobName]) => ({ jobName })) } };
    }
    if (query.includes("runOrError")) {
      const location = names.find((name) => JSON.stringify(variables).includes(name)) ?? "";
      const statuses = jobs[location] ?? ["QUEUED", "STARTED", "SUCCESS"];
      const at = seen.get(location) ?? 0;
      seen.set(location, at + 1);
      return { runOrError: { status: statuses[Math.min(at, statuses.length - 1)] } };
    }
    looks += 1;
    const loading = looks <= slow;
    return {
      instance: {
        daemonHealth: {
          allDaemonStatuses: ["SCHEDULER", "QUEUED_RUN_COORDINATOR"].map((daemonType) => ({
            daemonType,
            healthy: daemonType !== stopped,
            required: true,
          })),
        },
      },
      workspaceOrError: {
        locationEntries: names.map((name) => ({
          name,
          locationOrLoadError: loading
            ? null
            : { __typename: name === broken ? "PythonError" : "RepositoryLocation" },
        })),
      },
      repositoriesOrError: {
        nodes: names
          .filter((name) => name !== broken && !loading)
          .map((name) => ({
            name: "__repository__",
            location: { name },
            pipelines: [{ name: "scaffold_check" }],
          })),
      },
      runsOrError: {
        results: runs.map(([jobName, status, hoursAgo]) => ({
          jobName,
          status,
          updateTime: NOW - hoursAgo * 3600,
        })),
      },
    };
  };
  // Checks each reply against the schema, as the real one does.
  const ask: Ask = async ({ query, variables }, schema) =>
    Promise.resolve(Value.Parse(schema, reply(query, variables)));
  const clock = {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
      return Promise.resolve();
    },
  };
  return { ask, clock, canceled, launched };
}

const levels = async (fake: Fake) => {
  const { ask, clock } = dagster(fake);
  const found = await dagsterFindings(ask, clock);
  return found.filter(({ level }) => level !== "ok");
};

describe("Dagster", () => {
  test("is well when a job starts in each code location", async () => {
    expect(await levels({ runs: [["shopify_load", "SUCCESS", 1]] })).toEqual([]);
  });

  test("has a problem when jobs fail as they start, though every service is up", async () => {
    const [found, ...others] = await levels({ jobs: { ingestion: ["STARTING", "FAILURE"] } });
    expect(others).toEqual([]);
    expect(found?.level).toBe("problem");
    expect(found?.text).toContain("Jobs in ingestion can't run");
    expect(found?.text).toContain("DOCKER_SOCKET_GID");
  });

  test("has a problem when a job never gets past starting", async () => {
    expect(await levels({ jobs: { ingestion: ["STARTING"] } })).toMatchObject([
      { level: "problem" },
    ]);
  });

  test("is unsure when other jobs hold the queue, and leaves no test job behind", async () => {
    const { ask, clock, canceled } = dagster({
      jobs: { transformations: ["QUEUED"] },
      runs: [["shopify_load", "STARTED", 1]],
    });
    const found = await jobsStart(ask, clock);
    expect(found.map(({ level }) => level)).toEqual(["ok", "ok", "unsure"]);
    expect(canceled).toEqual(["transformations"]);
  });

  test("has a problem when nothing takes the test job from an empty queue", async () => {
    expect(await levels({ jobs: { ingestion: ["QUEUED"] } })).toMatchObject([{ level: "problem" }]);
  });

  test("counts the time a test job takes from when it leaves the queue", async () => {
    const queued = Array.from({ length: 175 }, () => "QUEUED");
    const slow = [...queued, ...Array.from({ length: 30 }, () => "STARTING"), "SUCCESS"];
    expect(await levels({ jobs: { ingestion: slow } })).toEqual([]);
    expect(await levels({ jobs: { ingestion: ["STARTED"] } })).toEqual([]);
  });

  test("starts no test job while Dagster's background work is stopped", async () => {
    const { ask, clock, launched } = dagster({ stopped: "QUEUED_RUN_COORDINATOR" });
    expect((await jobsStart(ask, clock)).map(({ level }) => level)).toEqual(["problem"]);
    expect(launched).toEqual([]);
  });

  test("names each job whose newest finished run failed this week", async () => {
    const [found] = await levels({
      runs: [
        ["squarespace_load", "STARTED", 0],
        ["squarespace_load", "FAILURE", 1],
        ["shopify_load", "SUCCESS", 2],
        ["shopify_load", "FAILURE", 3],
        ["removed_load", "FAILURE", 24 * 30],
        ["scaffold_check", "FAILURE", 1],
        ["dbt_check", "FAILURE", 1],
      ],
    });
    expect(found?.text).toContain("failed for: squarespace_load.");
  });

  test("names stopped background work and a code location that didn't load", async () => {
    const found = await levels({ stopped: "SCHEDULER", broken: "transformations" });
    expect(found.map(({ text }) => text).join(" ")).toMatch(/SCHEDULER.*transformations's jobs/u);
  });

  test("waits for a Dagster that has just started to load its jobs", async () => {
    expect(await levels({ slow: 5 })).toEqual([]);
    expect((await levels({ slow: 1000 })).map(({ level }) => level)).toContain("problem");
  });

  test("says after a restart only whether jobs start, not what failed before it", async () => {
    const { ask, clock } = dagster({ runs: [["shopify_load", "FAILURE", 1]] });
    expect((await jobsStart(ask, clock)).map(({ level }) => level)).toEqual(["ok", "ok", "ok"]);
  });
});

describe("the machine", () => {
  const prints =
    (text: string): Run =>
    async () =>
      Promise.resolve(text);

  test.each<[Finding["level"], string]>([
    ["ok", "cube\trunning\tUp 4 hours (healthy)\npermissions\texited\tExited (0) 4 hours ago"],
    ["ok", "smokescreen\trunning\tUp 4 hours"],
    ["problem", "cube\trunning\tUp 4 hours (unhealthy)"],
    ["problem", "postgres\texited\tExited (0) 2 minutes ago"],
    ["problem", "daemon\texited\tExited (1) 2 minutes ago"],
    ["problem", "daemon\trestarting\tRestarting (1) 2 seconds ago"],
    ["problem", ""],
  ])("is %s with containers %j", async (level, text) => {
    expect((await containers(prints(text), "dipper-juno", "Dipper")).level).toBe(level);
  });

  test("finds Dagster's address, and none when it isn't running", async () => {
    const running: Run = async (_program, verb) =>
      Promise.resolve(verb === "ps" ? "abc" : "127.0.0.1:3040");
    expect(await dagsterUrl(running, "analytics-juno")).toBe("http://127.0.0.1:3040");
    expect(await dagsterUrl(prints(""), "analytics-juno")).toBeUndefined();
  });

  test.each<[Finding["level"], number]>([
    ["ok", 20],
    ["problem", 3],
  ])("is %s with %d GB free", async (level, free) => {
    const table = `Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/sda1 1 1 ${String(free * 1024 * 1024)} 1% /`;
    expect((await disk(prints(table))).level).toBe(level);
  });

  test.each<[Finding["level"], string, string]>([
    [
      "ok",
      "ActiveState=active",
      "Result=success\nExecMainExitTimestamp=Fri 2026-12-25\nDropInPaths=/etc/x/offsite.conf",
    ],
    ["missing", "ActiveState=active", "Result=success\nExecMainExitTimestamp=Fri 2026-12-25"],
    ["problem", "ActiveState=active", "Result=exit-code\nExecMainExitTimestamp=Fri 2026-12-25"],
    ["missing", "ActiveState=active", "Result=success\nExecMainExitTimestamp="],
    ["missing", "ActiveState=inactive", "Result=success\nExecMainExitTimestamp="],
  ])("is %s with a backup timer that is %s", async (level, timer, service) => {
    const run: Run = async (...args) =>
      Promise.resolve(args.at(-1)?.endsWith(".timer") === true ? timer : service);
    expect((await backup(run, "juno")).level).toBe(level);
  });

  test.each<[Finding["level"], string, string]>([
    ["ok", "ActiveState=active", "Result=success"],
    ["ok", "ActiveState=active", "Result=exec-condition"],
    ["problem", "ActiveState=active", "Result=exit-code"],
    ["missing", "ActiveState=inactive", "Result=success"],
  ])(
    "is %s with an update timer that is %s and a last run of %s",
    async (level, timer, service) => {
      const run: Run = async (...args) =>
        Promise.resolve(args.at(-1)?.endsWith(".timer") === true ? timer : service);
      expect((await updates(run, "juno")).level).toBe(level);
    },
  );
});

describe("the web app", () => {
  const HERE = "http://127.0.0.1:5210";
  const HOSTED = {
    DIPPER_WEB_URL: HERE,
    DIPPER_PUBLIC_URL: "https://juno.example.com",
    DIPPER_SANDBOX_IMAGE: "dipper-sandbox:1.2.3",
    DIPPER_SANDBOX_RUNTIME: "runsc",
    DOCKER_HOST: "unix:///run/sandbox.sock",
  };
  const REPLIES = {
    [`${HERE}/healthz`]: "ok",
    [`${HERE}/version`]: "1.2.3",
    [`${HERE}/api/session`]: '{"methods":["google"]}',
    [`${HERE}/api/chat`]: '{"ok":true,"result":{"available":true,"images":true}}',
    "https://juno.example.com/version": "1.2.3",
    "http://127.0.0.1:5173/healthz": "ok",
    "http://127.0.0.1:5173/api/chat": '{"ok":true,"result":{"available":false}}',
  };

  /** What the doctor finds with these settings, when the web answers this and code can run or not. */
  async function found(
    settings: Readonly<Record<string, string>> | undefined,
    replies: Readonly<Record<string, string | undefined>> = {},
    { image = true, browser = true } = {},
  ) {
    const all: Readonly<Record<string, string | undefined>> = { ...REPLIES, ...replies };
    const run: Run = async (program, ...args) => {
      if (program === "docker") {
        expect(args.slice(0, 2)).toEqual(["--host", HOSTED.DOCKER_HOST]);
        return image ? "" : Promise.reject(new Error("No such image"));
      }
      if (program === "node") {
        expect(args.at(-1)).toContain("/.dipper/releases/1.2.3/dipper/packages/core/");
        return browser ? "" : Promise.reject(new Error("No such browser"));
      }
      return all[args.at(-1) ?? ""] ?? Promise.reject(new Error("refused"));
    };
    const now = settings === undefined ? undefined : new Map(Object.entries(settings));
    const findings = await webFindings(run, "/no/such/client", async () => Promise.resolve(now));
    return findings.filter(({ level }) => level !== "ok");
  }

  test("is well when people can reach it, sign in, chat and run code", async () => {
    expect(await found(HOSTED)).toEqual([]);
  });

  test("has a problem when it doesn't run or answer", async () => {
    expect(await found(undefined)).toMatchObject([{ level: "problem" }]);
    expect(await found(HOSTED, { [`${HERE}/healthz`]: undefined })).toMatchObject([
      { level: "problem" },
    ]);
  });

  test("has a problem when the release's sandbox image isn't where code runs", async () => {
    const [finding, ...others] = await found(HOSTED, {}, { image: false });
    expect(others).toEqual([]);
    expect(finding?.level).toBe("problem");
    expect(finding?.text).toContain("dipper-sandbox:1.2.3");
  });

  test("has a problem when the browser for screenshots doesn't start", async () => {
    const findings = await found(HOSTED, {}, { browser: false });
    expect(findings).toMatchObject([{ level: "problem" }]);
    expect(findings[0]?.text).toContain("Screenshots and PDFs fail");
  });

  test("names each part of setting up that is still to do", async () => {
    const findings = await found(
      { ...HOSTED, DIPPER_SANDBOX_RUNTIME: "" },
      {
        [`${HERE}/api/session`]: '{"methods":[]}',
        [`${HERE}/api/chat`]: '{"ok":true,"result":{"available":false}}',
        "https://juno.example.com/version": undefined,
      },
    );
    expect(findings.map(({ level }) => level)).toEqual([
      "missing",
      "missing",
      "missing",
      "missing",
    ]);
    expect((await found({ ...HOSTED, DIPPER_PUBLIC_URL: "" }))[0]?.text).toContain("Only this");
  });

  test("says so when the address reaches another Dipper", async () => {
    expect(await found(HOSTED, { "https://juno.example.com/version": "1.0.0" })).toMatchObject([
      { level: "missing" },
    ]);
  });

  test("has a problem with an answer it can't read", async () => {
    expect(await found(HOSTED, { [`${HERE}/api/session`]: "<html>" })).toMatchObject([
      { level: "problem" },
    ]);
  });

  test("asks an app that is no service only whether it answers and has a model", async () => {
    expect(await found({})).toMatchObject([{ level: "missing" }]);
  });
});
