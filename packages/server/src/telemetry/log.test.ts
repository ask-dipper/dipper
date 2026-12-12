import { afterEach, describe, expect, it, vi } from "bun:test";
import { addLogSink, errorName, log, reportError, withRequestId, type LogLine } from "./log.ts";

/** What a log call writes to each of the container's outputs, parsed. */
function captured(): { readonly out: unknown[]; readonly err: unknown[] } {
  const lines = { out: new Array<unknown>(), err: new Array<unknown>() };
  vi.spyOn(process.stdout, "write").mockImplementation((line) => {
    lines.out.push(JSON.parse(String(line)));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((line) => {
    lines.err.push(JSON.parse(String(line)));
    return true;
  });
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("log", () => {
  it("writes one JSON line with the event, its fields, and the request's ID", async () => {
    const lines = captured();
    await withRequestId("rid-1", async () => {
      await Promise.resolve();
      log("info", "server_started", { port: 5173 });
    });
    expect(lines.err).toEqual([]);
    expect(lines.out).toHaveLength(1);
    expect(lines.out[0]).toMatchObject({
      level: "info",
      event: "server_started",
      request_id: "rid-1",
      port: 5173,
    });
    expect(lines.out[0]).toHaveProperty("time");
  });

  it("writes warnings and errors to stderr, and leaves out the ID outside a request", () => {
    const lines = captured();
    log("warn", "request_rejected", { status: 400 });
    log("error", "request_crashed");
    expect(lines.out).toEqual([]);
    expect(lines.err).toMatchObject([
      { level: "warn", event: "request_rejected", status: 400 },
      { level: "error", event: "request_crashed" },
    ]);
    expect(lines.err[1]).not.toHaveProperty("request_id");
  });

  it("sends each line to an added sink too, until the sink is removed", () => {
    const lines = captured();
    const seen: LogLine[] = [];
    const remove = addLogSink((line) => seen.push(line));
    withRequestId("rid-2", () => {
      log("info", "one");
    });
    remove();
    log("info", "two");
    expect(seen).toEqual([{ level: "info", event: "one", fields: { request_id: "rid-2" } }]);
    expect(lines.out).toHaveLength(2);
  });
});

it("does not remove another sink when unsubscribing twice", () => {
  const lines = captured();
  const stop = addLogSink(vi.fn());
  const other = vi.fn();
  const stopOther = addLogSink(other);
  stop();
  stop();
  log("info", "still_logging");
  expect(other).toHaveBeenCalledOnce();
  expect(lines.out).toHaveLength(1);
  stopOther();
});

describe("reportError", () => {
  it("keeps thrown data and arbitrary error names out of every destination", () => {
    const lines = captured();
    const seen: unknown[][] = [];
    const stop = addLogSink((...args) => seen.push(args));
    const thrown = Object.assign(new TypeError("synthetic private message"), {
      name: "synthetic private name",
      cause: { input: "synthetic private input" },
    });
    try {
      reportError("command_failed", thrown);
      reportError("command_failed", { input: "synthetic private input" });
    } finally {
      stop();
    }
    expect(JSON.stringify(lines)).not.toContain("synthetic private");
    expect(seen).toEqual([
      [{ level: "error", event: "command_failed", fields: { error: "TypeError" } }],
      [{ level: "error", event: "command_failed", fields: { error: "object" } }],
    ]);
  });

  it("reports the same class and severity to the console and added sinks", () => {
    const lines = captured();
    const seen: LogLine[] = [];
    const remove = addLogSink((line) => seen.push(line));
    const thrown = new TypeError("No orders for jo@shop.com");
    reportError("request_crashed", thrown);
    reportError("mcp_failed", thrown, "warn");
    remove();
    expect(lines.err).toMatchObject([
      { level: "error", event: "request_crashed", error: "TypeError" },
      { level: "warn", event: "mcp_failed", error: "TypeError" },
    ]);
    expect(JSON.stringify(lines.err)).not.toContain("jo@shop.com");
    expect(seen).toEqual([
      { level: "error", event: "request_crashed", fields: { error: "TypeError" } },
      { level: "warn", event: "mcp_failed", fields: { error: "TypeError" } },
    ]);
  });

  it("hands a sink nothing thrown for a line that reports no failure", () => {
    captured();
    const seen: unknown[][] = [];
    const remove = addLogSink((...given) => seen.push(given));
    log("info", "one");
    remove();
    expect(seen).toEqual([[{ level: "info", event: "one", fields: {} }]]);
  });
});

describe("errorName", () => {
  it("names an error's class, never its message", () => {
    expect(errorName(new TypeError("No orders for jo@shop.com"))).toBe("TypeError");
    expect(errorName("jo@shop.com")).toBe("string");
  });
});
