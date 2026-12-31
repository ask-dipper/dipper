// home.steps.get: which steps Home offers whom, what counts as done, and what's new.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { resultOf } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { calendarCubeText } from "../cubes/calendar-file.ts";
import { geoCubeText } from "../geo/geo-file.ts";
import { HomeSteps, NEWS, type HomeStep } from "../home/steps.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { memoryAccounts } from "../test/accounts.ts";
import { aiAdmin } from "../test/ai.ts";
import { clientRepo, contextIn } from "../test/client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const NOON = new Date("2026-12-25T17:00:00.000Z");
const stores = () =>
  memoryStores((error) => {
    throw error;
  });

/** What Home offers the person, on Christmas Day 2026. */
async function read(context: Context): Promise<HomeSteps> {
  return Value.Parse(
    HomeSteps,
    resultOf(await runCommand("home.steps.get", {}, { ...context, now: () => NOON })),
  );
}
const steps = async (context: Context): Promise<HomeStep[]> =>
  (await read(context)).list?.steps ?? [];
const done = async (context: Context): Promise<string[]> =>
  (await steps(context)).flatMap((step) => (step.done ? [step.id] : []));
const titles = async (context: Context): Promise<string[]> =>
  (await read(context)).news.map(({ title }) => title);

/** A repo as client:new leaves it: one admin, the cubes every workspace gets, and no app. */
async function newWorkspace(people = "[{ email: maya@acme.com, role: editor, admin: true }]") {
  const repoDir = await clientRepo(false);
  await rm(join(repoDir, "apps"), { recursive: true });
  await writeFile(join(repoDir, "access.yaml"), `people: ${people}\n`);
  await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
  const model = async (name: string, text: string) =>
    writeFile(join(repoDir, "model", "cubes", `${name}.yml`), text);
  await model("calendar", calendarCubeText({ timezone: "America/New_York" }));
  await model("geo", geoCubeText());
  return { repoDir, model };
}

describe("setting the workspace up", () => {
  it("starts an admin at turning on chat, and names who does the steps they can't", async () => {
    const { repoDir } = await newWorkspace();
    const { context } = await aiAdmin("");
    await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: America/New_York\n");
    const maya = { ...context, ...stores(), repoDir };
    expect(await read(maya)).toMatchObject({
      list: {
        title: "Set up Dipper",
        steps: [
          { id: "chat", done: false, button: { label: "Set up chat", page: "/settings/api" } },
          { id: "data", done: false, who: "Needs a developer" },
          { id: "numbers", done: false, who: "Needs a developer" },
          // Chat can't answer yet, so building an app opens its page in the docs.
          { id: "app", done: false, button: { page: "/docs/build-an-app.html" } },
          { id: "invite", done: false },
          { id: "home", done: false },
        ],
      },
    });
  });

  it("ticks each step once the workspace has what it asks for", async () => {
    const { repoDir, model } = await newWorkspace(
      "[{ email: maya@acme.com, role: editor, admin: true }, { email: omar@acme.com, role: developer }]",
    );
    const kept = stores();
    const omar = { ...contextIn(repoDir, "omar@acme.com", CUBE), ...kept };
    expect(await done(omar)).toEqual(["invite"]);
    expect((await steps(omar)).find(({ id }) => id === "home")?.who).toBe("Ask maya@acme.com");
    await model("orders", "cubes: [{ name: orders, sql_table: marts.orders }]\n");
    expect(await done(omar)).toEqual(["data", "invite"]);
    await model(
      "orders",
      "cubes: [{ name: orders, sql_table: marts.orders, measures: [{ name: count, type: count }] }]\n",
    );
    expect(await done(omar)).toEqual(["data", "numbers", "invite"]);
  });

  it("goes only to those with some of it left to do", async () => {
    const repoDir = await clientRepo(false);
    const kept = stores();
    const as = (email: string) => ({ ...contextIn(repoDir, email, CUBE), ...kept });
    expect((await read(as("maya@acme.com"))).list?.title).toBe("Set up Dipper");
    expect((await read(as("sam@acme.com"))).list?.title).toBe("Get to know Dipper");
    await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
    await writeFile(
      join(repoDir, "model", "cubes", "orders.yml"),
      "cubes: [{ name: orders, sql_table: marts.orders, measures: [{ name: count, type: count }] }]\n",
    );
    // What is left is an admin's.
    expect((await read(as("omar@acme.com"))).list?.title).toBe("Get to know Dipper");
    expect((await read(as("maya@acme.com"))).list?.title).toBe("Set up Dipper");
    expect(
      await runCommand("home.starter.set", { version: 0, starterVersion: 0 }, as("maya@acme.com")),
    ).toMatchObject({ ok: true });
    expect((await read(as("maya@acme.com"))).list?.title).toBe("Get to know Dipper");
  });
});

describe("getting one person started", () => {
  it("counts what they have, and asks in the chat only while it can answer", async () => {
    const { context } = await aiAdmin(
      "timezone: America/New_York\nmodels: { primary: anthropic/claude-large }\n",
      { aiServerKeys: ["anthropic"] },
    );
    const sam = {
      ...contextIn(context.repoDir, "sam@acme.com", CUBE),
      ...stores(),
      ...{ aiKeys: context.aiKeys, aiCatalog: context.aiCatalog, aiHost: context.aiHost },
      surface: { name: "web", via: "session" } as const,
      accounts: memoryAccounts(),
      libraryDir: await tempFolder(),
    };
    const offered = await steps(sam);
    expect(offered.map(({ id }) => id)).toEqual(["pin", "connect", "alert", "skill"]);
    expect(offered.map((step) => step.done)).toEqual([false, true, false, false]);
    expect(offered[2]?.button).toEqual({
      label: "Set an alert",
      ask: "I'd like to set an alert. Ask me which number to watch.",
    });
    expect(await runCommand("pin.add", { app: "sales" }, sam)).toMatchObject({ ok: true });
    const skill = {
      title: "Weekly wrap",
      description: "Sums up the week.",
      instructions: "List what changed.",
      intendedAudience: "Me",
    };
    expect(await runCommand("skill.create", skill, sam)).toMatchObject({ ok: true });
    expect(await done(sam)).toEqual(["pin", "connect", "skill"]);
    // A skill of Sam's is no step of Li's.
    expect(await done({ ...sam, person: { ...sam.person, email: "li@acme.com" } })).toEqual([]);
  });

  it("leaves out every step it can't check, and so the list", async () => {
    const sam = contextIn(await clientRepo(false), "sam@acme.com", CUBE);
    expect(await read(sam)).not.toHaveProperty("list");
  });
});

describe("what's new", () => {
  it("goes to the people who can use it, newest first, for 30 days", async () => {
    const repoDir = await clientRepo(false);
    const as = (email: string) => contextIn(repoDir, email, CUBE);
    expect(await titles(as("sam@acme.com"))).toEqual([
      "See what Dipper always reads",
      "See what Dipper knows",
      "Pick how technical Dipper talks",
      "Bring a chart from any app onto Home",
      "Answer approval requests in your Inbox",
    ]);
    expect(await titles(as("nia@acme.com"))).toContain("Choose your AI models");
    expect(await titles(as("ana@acme.com"))).toContain("Test a custom app");
    expect(await titles(as("omar@acme.com"))).toContain("Compare US markets");
    const later = { ...as("sam@acme.com"), now: () => new Date("2027-02-01T17:00:00.000Z") };
    expect(resultOf(await runCommand("home.steps.get", {}, later))).toEqual({ news: [] });
    const days = NEWS.map(({ added }) => added);
    expect(days).toEqual(days.toSorted().toReversed());
  });
});
