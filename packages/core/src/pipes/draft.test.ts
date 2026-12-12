import { describe, expect, it } from "bun:test";
import { parse } from "yaml";
import { HELPDESK, HELPDESK_CODE, HELPDESK_PYTHON } from "../test/pipes.ts";
import { pipeCodeFile, pipeProblems, pipeText, secretsOf } from "./draft.ts";

describe("pipeProblems", () => {
  it("finds none in a pipe that keeps Pipelines' rules", () => {
    expect(pipeProblems(HELPDESK)).toEqual([]);
    expect(secretsOf(HELPDESK)).toEqual(["api_token"]);
  });

  it.each([
    [{ client: { ...HELPDESK.client, base_url: "https://evil.example/" } }, "one of hosts"],
    [{ client: { ...HELPDESK.client, base_url: "http://api.helpdesk.example/" } }, "https"],
    [{ resources: [{ name: "t", endpoint: { path: "https://evil.example/x" } }] }, "address"],
    [{ resource_defaults: { primary_key: { setting: "api_token" } } }, "only client.auth"],
    [{ keys: [] }, "keys needs a field for api_token"],
    [{ client: { ...HELPDESK.client, headers: { Authorization: "Bearer x" } } }, "Authorization"],
    [{ resources: [{ name: "tickets" }, { name: "tickets" }] }, "Two resources"],
  ])("refuses %j", (change, problem) => {
    expect(pipeProblems({ ...HELPDESK, ...change }).join(" ")).toContain(problem);
  });
});

describe("pipeText", () => {
  it("writes the file Pipelines reads, with the description as a comment", () => {
    const text = pipeText(HELPDESK);
    expect(text.startsWith("# Tickets from the help desk.\n")).toBe(true);
    expect(parse(text)).toEqual({
      hosts: HELPDESK.hosts,
      client: HELPDESK.client,
      resource_defaults: { primary_key: "id" },
      resources: HELPDESK.resources,
    });
  });
});

describe("a pipe with a Python resource", () => {
  it("keeps the rules, and its code names the settings its key form asks for", () => {
    expect(pipeProblems(HELPDESK_PYTHON)).toEqual([]);
    expect(secretsOf(HELPDESK_PYTHON)).toEqual(["client_secret"]);
    expect(pipeCodeFile("helpdesk")).toBe("pipes/helpdesk.py");
  });

  it("writes the function's name and the settings in the file, and never the code", () => {
    const text = pipeText(HELPDESK_PYTHON);
    expect(text).not.toContain("def tickets");
    expect(parse(text)).toEqual({
      hosts: HELPDESK_PYTHON.hosts,
      client: HELPDESK_PYTHON.client,
      python: { settings: ["client_secret"] },
      resources: HELPDESK_PYTHON.resources,
    });
  });

  const tickets = { name: "tickets", python: "tickets" };
  it("needs the code its resources name", () => {
    const { code: _code, ...codeless } = HELPDESK_PYTHON;
    expect(pipeProblems(codeless).join(" ")).toContain("give its code");
  });

  it.each([
    [{ code: "def other(http, since=None):\n    yield {}\n" }, "must define tickets"],
    [{ resources: [{ ...tickets, endpoint: { path: "tickets" } }] }, "not endpoint"],
    [{ resources: [{ name: "notes", endpoint: { path: "notes" } }] }, "no resource names"],
    [{ python: { settings: ["client_secret", "other"] } }, "keys needs a field for other"],
    [{ keys: [] }, "keys needs a field for client_secret"],
  ])("refuses %j", (change, problem) => {
    expect(pipeProblems({ ...HELPDESK_PYTHON, ...change }).join(" ")).toContain(problem);
  });

  it("refuses settings for code when no resource names a function", () => {
    const { code: _code, ...settingsOnly } = HELPDESK_PYTHON;
    const draft = { ...settingsOnly, resources: [{ name: "notes", endpoint: { path: "notes" } }] };
    expect(pipeProblems(draft).join(" ")).toContain("python.settings needs a resource");
    expect(HELPDESK_CODE).toContain("def tickets");
  });
});
