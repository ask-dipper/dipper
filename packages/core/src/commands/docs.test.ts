import { describe, expect, it } from "bun:test";
import { guidePages } from "../guide/pages.ts";
import { searchDocs } from "../guide/search.ts";
import { runCommand } from "../registry.ts";
import { contextIn, supportContext } from "./client-repo.ts";

const as = (email: string) =>
  contextIn("/nowhere", email, { apiUrl: "http://127.0.0.1:1", secret: "test" });
const viewer = as("sam@acme.com");
const editor = as("li@acme.com");
const developer = as("omar@acme.com");
const readOnly = { ...developer, surface: { name: "mcp", scope: "read" } } as const;

it("keeps public articles separate from the agent's guide commands", async () => {
  const article = { name: "build-an-app" };
  const guide = { name: "build-a-dashboard" };
  expect(await runCommand("guide.get", article, developer)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await runCommand("docs.get", guide, developer)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await runCommand("command.list", { group: "guide" }, developer)).toMatchObject({
    ok: true,
    result: { commands: [{ name: "guide.list" }, { name: "guide.get" }] },
  });
});

describe("docs.search", () => {
  it("lists all readable articles without a search, including developer pages for support", async () => {
    const support = supportContext("/nowhere", developer.cube);
    const viewerSupport = { ...support, person: { ...support.person, role: "viewer" as const } };
    const publicPage: unknown = expect.objectContaining({
      name: "how-dipper-builds-a-pipeline",
      for: "everyone",
    });
    const developerPage: unknown = expect.objectContaining({
      name: "build-a-connector",
      for: "developers",
    });
    const visible: unknown = expect.arrayContaining([developerPage]);
    const hidden: unknown = expect.not.arrayContaining([
      expect.objectContaining({ for: "developers" }),
    ]);
    for (const person of [
      viewer,
      editor,
      as("nia@acme.com"),
      as("maya@acme.com"),
      developer,
      viewerSupport,
    ]) {
      const listed = await runCommand("docs.search", {}, person);
      expect(listed).toMatchObject({ ok: true, result: { commands: [] } });
      expect(listed).toHaveProperty("result.pages", expect.arrayContaining([publicPage]));
      expect(listed).toHaveProperty(
        "result.pages",
        person === developer || person === viewerSupport ? visible : hidden,
      );
    }
  });

  it("finds a walkthrough from a question and looks up a command by its exact name", async () => {
    const result = await runCommand(
      "docs.search",
      { query: "How do I publish a dashboard?" },
      viewer,
    );
    expect(result).toHaveProperty("result.pages.0.name", "build-an-app");
    const exact = await runCommand("docs.search", { query: "stats.cluster" }, viewer);
    expect(exact).toHaveProperty("result.commands.0.name", "stats.cluster");
  });

  it("does not advertise a removed setup plugin", async () => {
    expect(await runCommand("docs.get", { name: "shopify-sales" }, viewer)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it.each([
    ["What can you do?", "welcome"],
    ["What is Dipper?", "welcome"],
    ["How do I sign in?", "sign-in"],
    ["freshness", "freshness"],
    ["Connect to ChatGPT", "external-chat"],
    ["How can I make a dashboard?", "build-an-app"],
    ["Can I build a dashboard?", "build-an-app"],
    ["How do I get started?", "welcome"],
    ["How do I check if my data is fresh?", "freshness"],
    ["Create an app", "build-an-app"],
    ["share a skill", "skills"],
    ["resume an investigation", "working-notes"],
    ["load history", "load-history"],
    ["trim older data", "trim-history"],
    ["choose a chart", "charts"],
    ["connect Google Sheets", "google-sheets"],
    ["remove a source", "remove-a-source"],
    ["track changes to a row", "snapshots"],
    ["upload a CSV", "seeds"],
    ["group apps into a hub", "hubs"],
    ["manage workspace settings", "workspace-settings"],
    ["record an event", "events"],
    ["explore lineage on the Data page", "browse-data"],
  ])("finds the specific task for '%s' before a broad guide", async (query, article) => {
    expect(await runCommand("docs.search", { query }, developer)).toHaveProperty(
      "result.pages.0.name",
      article,
    );
  });

  it("prefers publishing the dashboard over unrelated kinds of publishing", async () => {
    const result = await runCommand("docs.search", { query: "publish a dashboard" }, editor);
    expect(result).toHaveProperty("result.commands.0.name", "app.publish");
  });

  it("starts broad capability questions with the product overview", async () => {
    const result = await runCommand("docs.search", { query: "What can Dipper do?" }, viewer);
    expect(result).toHaveProperty("result.pages.0.name", "welcome");
  });

  it("looks inside the article, not just its title, and returns no hits for an unknown term", async () => {
    const result = await runCommand("docs.search", { query: "Ultrafast" }, developer);
    expect(result.ok && result.result).toHaveProperty("pages.0.name", "chat-settings");
    expect(await runCommand("docs.search", { query: "zzzznowhere" }, viewer)).toEqual({
      ok: true,
      result: { pages: [], commands: [] },
    });
  });

  it("matches exact phrases even when wrapped across Markdown lines", () => {
    const hits = searchDocs(
      [{ name: "welcome", title: "Welcome", text: "Ask in chat: “What can you\n  do?”" }],
      "What can you do?",
    );
    expect(hits.map(({ name }) => name)).toEqual(["welcome"]);
  });

  it("omits restricted pages even in a topic listing and checks the connection before ranking commands", async () => {
    const privatePage: unknown = expect.objectContaining({ for: "developers" });
    for (const input of [{}, { query: "load data" }]) {
      const found = await runCommand("docs.search", input, as("nia@acme.com"));
      expect(found.ok && found.result).toHaveProperty(
        "pages",
        expect.not.arrayContaining([privatePage]),
      );
    }
    const result = await runCommand("docs.search", { query: "app.publish" }, readOnly);
    expect(result.ok && result.result).toHaveProperty(
      "commands",
      expect.not.arrayContaining([expect.objectContaining({ name: "app.publish" })]),
    );
    const list = await runCommand("docs.search", {}, developer);
    expect(list.ok && list.result).toHaveProperty("pages", expect.arrayContaining([privatePage]));
  });
});

describe("docs.get", () => {
  it("loads a developer article with its steps and available actions", async () => {
    const got = await runCommand("docs.get", { name: "load-data" }, developer);
    expect(got).toMatchObject({
      ok: true,
      result: {
        title: "Load data",
        file: "dipper:docs/guide/load-data.md",
        for: "developers",
      },
    });
    expect(got).toHaveProperty("result.text", expect.stringContaining("## Start a load"));
    expect(got).toHaveProperty(
      "result.commands",
      expect.arrayContaining([expect.objectContaining({ name: "load.start" })]),
    );
  });

  it("returns the actual Markdown with separate command hints for this person and surface", async () => {
    const text = (await guidePages()).find((page) => page.name === "build-an-app")?.text;
    expect(text).toContain("## Build a dashboard from a chart");
    const about: unknown = expect.any(String);
    const publish: unknown = expect.objectContaining({
      name: "app.publish",
      effects: "write",
      about,
    });
    const allowed: unknown = expect.arrayContaining([publish]);
    const denied: unknown = expect.not.arrayContaining([publish]);
    for (const context of [editor, viewer, readOnly]) {
      const result = await runCommand("docs.get", { name: "build-an-app" }, context);
      expect(result).toMatchObject({
        ok: true,
        result: { text, file: "dipper:docs/guide/build-an-app.md" },
      });
      expect(result.ok && result.result).toHaveProperty(
        "commands",
        context === editor ? allowed : denied,
      );
    }
  });

  it("does not distinguish a restricted article from a missing one and rejects paths", async () => {
    for (const name of ["load-data", "no-such-page"]) {
      expect(await runCommand("docs.get", { name }, viewer)).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
    }
    expect(await runCommand("docs.get", { name: "../access" }, developer)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });
});
