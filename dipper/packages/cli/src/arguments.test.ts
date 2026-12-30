// Every CLI option against every kind of call: options outside the call's allow-list are refused
// before anything is sent, naming the option and the call, while --json keeps an error envelope
// and `dipper mcp` keeps stdout clean for JSON-RPC.
import { afterEach, describe, expect, it } from "bun:test";
import {
  ACTION_OPTIONS,
  ALL_OPTIONS,
  parse,
  REVIEW,
  unsupportedOption,
  type Action,
  type OptionName,
} from "./arguments.ts";
import { closeHosts, json, laptop, printed, startHost } from "../test/fake-host.ts";

afterEach(closeHosts);

const BOOLEAN_OPTIONS = new Set<OptionName>([
  "all",
  "confirm",
  "help",
  "json",
  "local",
  "read-only",
  "version",
  "wait",
]);

const flagArgs = (option: OptionName): string[] =>
  BOOLEAN_OPTIONS.has(option) ? [`--${option}`] : [`--${option}`, "value"];

const CALLS: readonly (readonly [Action, readonly string[]])[] = [
  ["version", ["--version"]],
  ["help", ["help", "query.run"]],
  ["workspace", ["run.history"]],
  ["ask", ["ask", "What sold?"]],
  ["mcp", ["mcp"]],
  ["validate", ["validate"]],
  [REVIEW, [REVIEW]],
  ["login", ["login", "https://acme.dipper.app"]],
  ["logout", ["logout"]],
  ["hosts", ["hosts"]],
  ["status", ["status"]],
];

it("accepts grep arguments after context.search without interpreting patterns as CLI options", () => {
  const grep = ["-inE", "-e", "drop|launch", "-e", "--host"];
  const call = parse(["--as", "sam@acme.com", "context.search", ...grep]);
  expect(call.positionals).toEqual(["context.search", JSON.stringify({ grep })]);
  expect(call.values).toEqual({ as: "sam@acme.com" });
  expect(parse(["context.search", "spring drop"]).positionals).toEqual([
    "context.search",
    JSON.stringify({ grep: ["spring drop"] }),
  ]);
  const input = '{"grep":["-i","spring"],"type":"event"}';
  expect(parse(["context.search", input, "--json"]).positionals).toEqual(["context.search", input]);
  expect(parse(["context.search", "--help"]).action).toBe("help");
  expect(parse(["context.search", "--as", "sam@acme.com", "-n", "^title:"]).positionals).toEqual([
    "context.search",
    JSON.stringify({ grep: ["-n", "^title:"] }),
  ]);
  expect(parse(["ask", "context.search"]).positionals).toEqual(["ask", "context.search"]);
});

describe("CLI option allow-table", () => {
  it("refuses every disallowed option for every kind of call, naming the option and call", () => {
    expect<string[]>(CALLS.map(([action]) => action).toSorted()).toEqual(
      Object.keys(ACTION_OPTIONS).toSorted(),
    );
    for (const [action, base] of CALLS) {
      const allowed = ACTION_OPTIONS[action];
      for (const option of ALL_OPTIONS) {
        if (allowed.has(option)) {
          continue;
        }
        // --version and --help take precedence over other actions when parsed.
        if (option === "version" || (option === "help" && action !== "version")) {
          continue;
        }
        const parsed = parse([...base, ...flagArgs(option)]);
        expect(parsed.action).toBe(action);
        const problem = unsupportedOption(parsed);
        expect(problem).toContain(`--${option}`);
        expect(problem).toContain(
          action === "version" ? "--version" : action === "workspace" ? "run.history" : action,
        );
      }
    }
  });

  it("refuses unknown --input on a workspace command before contacting the host", async () => {
    const host = await startHost({
      "/api/commands/run.history": (_got, response) => {
        json(response, { ok: true, result: [] });
      },
    });
    const { run } = await laptop({ DIPPER_HOST_URL: host.url, DIPPER_TOKEN: "t" });

    const text = await run(["run.history", "--input", '{"source":"shopify"}']);
    expect(text.code).toBe(1);
    expect(text.err).toContain("--input");
    expect(host.got).toHaveLength(0);

    const enveloped = await run(["run.history", "--input", '{"source":"shopify"}', "--json"]);
    expect(enveloped.code).toBe(1);
    const inputHint: unknown = expect.stringContaining("--input");
    expect(printed(enveloped)).toMatchObject({
      ok: false,
      error: {
        code: "invalid_input",
        message: inputHint,
      },
    });
    expect(host.got).toHaveLength(0);
  });

  it("refuses disallowed options on dipper mcp on stderr without writing to stdout", async () => {
    const { run } = await laptop({});
    const cases: readonly (readonly [string, ...string[]])[] = [
      ["--json"],
      ["--out", "file.csv"],
      ["--input-file", "in.json"],
    ];
    for (const extra of cases) {
      const result = await run(["mcp", ...extra]);
      expect(result.code).toBe(1);
      expect(result.out).toBe("");
      expect(result.err).toContain(`mcp doesn't take ${extra[0]}`);
    }
  });
});
