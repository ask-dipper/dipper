import { afterEach, beforeEach, expect, it, setSystemTime } from "bun:test";
import { reloadUntilGone } from "../loads/reload.ts";
import { NoReply } from "../upstream.ts";
import type { Ask } from "./ask.ts";
import { dagsterAsk, dagsterPorts } from "./client.ts";
import { startFakeDagster, type FakeDagster } from "./fake.ts";
import { reloadLocation } from "./locations.ts";

let fake: FakeDagster;
beforeEach(async () => {
  fake = await startFakeDagster();
});
afterEach(() => {
  fake.close();
  setSystemTime();
});

const ready = { __typename: "RepositoryLocation" };
const marker = { key: "analytics/reload", value: "restart" };
const entry = (versionKey: string, locationOrLoadError: unknown = ready) => ({
  name: "ingestion",
  displayMetadata: [marker],
  versionKey,
  locationOrLoadError,
});
const workspace = (...locationEntries: unknown[]) => ({
  body: { data: { workspaceOrError: { __typename: "Workspace", locationEntries } } },
});
const shutdown = {
  body: { data: { stopped: { __typename: "ShutdownRepositoryLocationSuccess" } } },
};
const listed = {
  body: {
    data: {
      repositoriesOrError: { __typename: "RepositoryConnection", nodes: [] },
      runsOrError: { __typename: "Runs", results: [] },
    },
  },
};
const rejected = {
  __typename: "PythonError",
  className: "DagsterUserCodeProcessError",
  message: "Could not load definitions",
  causes: [{ message: "client.yaml: invalid refresh" }],
};

it("waits for a different healthy server in the requested location before checking the edit", async () => {
  const old = entry("one");
  const starting = entry("disconnected", {
    __typename: "PythonError",
    className: "DagsterUserCodeUnreachableError",
  });
  fake.replies.push(
    workspace(old),
    shutdown,
    workspace(old, { ...entry("other"), name: "transformations" }),
    workspace(starting),
    workspace(entry("two")),
    listed,
    listed,
  );
  const result = await dagsterPorts(fake.url).loads.reload({
    location: "ingestion",
    settled: () => true,
  });
  expect(result).toEqual({ ok: true });
  expect(fake.received[1]?.query).toContain("shutdownRepositoryLocation");
  expect(fake.received[1]?.variables).toEqual({ location: "ingestion" });
  expect(fake.received.slice(2, 5).every(({ query }) => query.includes("workspaceOrError"))).toBe(
    true,
  );
  expect(fake.received.filter(({ query }) => query.startsWith("mutation"))).toHaveLength(1);
});

it("reports invalid definitions and still discovers and restarts that location for rollback", async () => {
  const failed = workspace(entry("error", rejected));
  fake.replies.push(
    workspace(entry("one")),
    shutdown,
    failed,
    failed,
    failed,
    shutdown,
    workspace(entry("two")),
    listed,
    listed,
  );
  const { loads } = dagsterPorts(fake.url);
  const reload = async () => loads.reload({ location: "ingestion", settled: () => true });
  expect(await reload()).toMatchObject({ ok: false, reason: "client.yaml: invalid refresh" });
  expect(await loads.locations()).toEqual(["ingestion"]);
  expect(await reload()).toEqual({ ok: true });
  expect(
    fake.received.filter(({ query }) => query.includes("shutdownRepositoryLocation")),
  ).toHaveLength(2);
});

it("never stops an unmarked location, even one with the same name", async () => {
  fake.replies.push(
    workspace({ ...entry("one"), displayMetadata: [] }),
    {
      body: {
        data: { reloaded: { __typename: "WorkspaceLocationEntry", locationOrLoadError: ready } },
      },
    },
    listed,
    listed,
  );
  const outcome = await dagsterPorts(fake.url).loads.reload({
    location: "ingestion",
    settled: () => false,
  });
  expect(outcome.ok).toBe(false);
  expect(fake.received[1]?.query).toContain("reloadRepositoryLocation");
  expect(fake.received.some(({ query }) => query.includes("shutdownRepositoryLocation"))).toBe(
    false,
  );
});

it("confirms the new version if a shutdown reply or a subsequent poll is lost", async () => {
  const ask = dagsterAsk(fake.url);
  let shutdowns = 0;
  let lostPoll = false;
  const unreliable: Ask = async (question, schema) => {
    if (question.query.includes("shutdownRepositoryLocation")) {
      shutdowns += 1;
      throw new NoReply("upstream", "The response was lost.");
    }
    if (shutdowns && !lostPoll) {
      lostPoll = true;
      throw new NoReply("upstream", "The connection was lost.");
    }
    return ask(question, schema);
  };
  fake.replies.push(workspace(entry("old")), workspace(entry("new")));
  expect(await reloadLocation(unreliable, "ingestion")).toEqual({ ok: true });
  expect(shutdowns).toBe(1);
  expect(lostPoll).toBe(true);
  expect(fake.received).toHaveLength(2);
});

it("repairs a failed location before another server can confirm that its missing job is gone", async () => {
  const other = { ...entry("other"), name: "transformations" };
  const failed = workspace(other, entry("error", rejected));
  fake.replies.push(failed, failed, shutdown, workspace(other, entry("healthy")), listed, listed);
  const { loads } = dagsterPorts(fake.url);
  expect(
    await reloadUntilGone(loads, (now) => now.find(({ name }) => name === "orders_load")),
  ).toEqual({ ok: true });
  expect(fake.received[2]?.variables).toEqual({ location: "ingestion" });
});

it("reports a refused restart without attempting another mutation", async () => {
  fake.replies.push(workspace(entry("one")), {
    body: { data: { stopped: { __typename: "UnauthorizedError", message: "Not allowed" } } },
  });
  expect(
    await dagsterPorts(fake.url).loads.reload({ location: "ingestion", settled: () => true }),
  ).toMatchObject({
    ok: false,
    reason: "Not allowed",
  });
  expect(fake.received).toHaveLength(2);
});

it("can't confirm a change from the old server even when its jobs already match", async () => {
  fake.replyTo = (query) => {
    if (query.includes("shutdownRepositoryLocation")) {
      setSystemTime(new Date(Date.now() + 61_000));
      return shutdown;
    }
    return workspace(entry("old"));
  };
  const outcome = await dagsterPorts(fake.url).loads.reload({
    location: "ingestion",
    settled: () => true,
  });
  expect(outcome).toEqual({
    ok: false,
    reason: "Dagster didn't confirm a new code server within 60 seconds.",
  });
  expect(fake.received).toHaveLength(2);
});

it("checks the jobs after a restart even if the new server is healthy", async () => {
  fake.replies.push(workspace(entry("old")), shutdown, workspace(entry("new")), listed, listed);
  const outcome = await dagsterPorts(fake.url).loads.reload({
    location: "ingestion",
    settled: (loads) => loads.some((load) => load.name === "orders_load"),
  });
  expect(outcome).toMatchObject({ ok: false, unchanged: true });
  expect(fake.received.at(-1)?.query).toContain("runsOrError");
});

it("cannot confirm a removed load by looking at another server when the first one failed", async () => {
  const second = { ...entry("other"), name: "transformations" };
  const before = workspace(entry("one"), second);
  const failed = workspace(entry("error", rejected), second);
  fake.replies.push(
    before,
    before,
    shutdown,
    failed,
    failed,
    shutdown,
    workspace(entry("error", rejected), { ...second, versionKey: "new" }),
    listed,
    listed,
  );
  const { loads } = dagsterPorts(fake.url);
  const result = await reloadUntilGone(loads, (now) =>
    now.find(({ name }) => name === "orders_load"),
  );
  expect(result).toEqual({ ok: false, reason: "ingestion: client.yaml: invalid refresh" });
  expect(
    fake.received.filter(({ query }) => query.includes("shutdownRepositoryLocation")),
  ).toHaveLength(1);
});
