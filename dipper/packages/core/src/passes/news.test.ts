// News in people's Inboxes: who is sent it, and that nobody is sent it twice.
import { beforeEach, expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NEWS } from "../home/steps.ts";
import { memoryStores } from "../stores.ts";
import type { OpenStores } from "../store-types.ts";
import { clientRepo } from "../test/client-repo.ts";
import { sendNews } from "./news.ts";

const TEMPLATE = "start-an-app-from-a-template";
const ADMINS = "choose-your-ai-models";
const DEVELOPERS = "try-a-cube-change-in-a-dashboard";
const EDITOR = "edie@acme.com";
const ADMIN = "ada@acme.com";
const VIEWER = "vic@acme.com";
const SUPPORT = "help@dipper.test";

let stores: OpenStores;
let repoDir: string;
beforeEach(async () => {
  stores = memoryStores((error) => {
    throw error;
  });
  repoDir = await clientRepo(false);
  await writeFile(
    join(repoDir, "access.yaml"),
    `people:
  - { email: ${EDITOR}, role: editor }
  - { email: ${ADMIN}, role: viewer, admin: true }
  - { email: ${VIEWER}, role: viewer }
  - { email: ${SUPPORT}, role: developer, support: true }
`,
  );
});

const pass = async (day = "2026-12-28", over: Partial<OpenStores> = {}) =>
  sendNews(
    { ...stores, ...over },
    { repoDir, timezone: "America/New_York", now: new Date(`${day}T17:00:00.000Z`) },
  );
const subjects = async (person: string) =>
  (await stores.inbox.list(person)).map(({ subject }) => subject);
/** A workspace that has had all the news but this. */
const hadAllBut = async (...ids: string[]) =>
  stores.news.add(NEWS.map(({ id }) => id).filter((id) => !ids.includes(id)));

it("gives every piece of news an ID of its own", () => {
  expect(new Set(NEWS.map(({ id }) => id)).size).toBe(NEWS.length);
});

it("sends nothing at the first look, and notes what was there", async () => {
  expect(await pass()).toBe(0);
  expect(await subjects(EDITOR)).toEqual([]);
  expect(await stores.news.list()).toHaveLength(NEWS.length);
});

it("sends new news to the people who can use it, with the button that tries it", async () => {
  await hadAllBut(TEMPLATE, ADMINS, DEVELOPERS);
  expect(await pass()).toBe(3);
  expect(await subjects(EDITOR)).toEqual(["Start an app from a template"]);
  expect(await subjects(ADMIN)).toEqual(["Choose your AI models"]);
  expect(await subjects(VIEWER)).toEqual([]);
  expect(await subjects(SUPPORT)).toEqual([]);
  const [row] = await stores.inbox.list(EDITOR);
  expect(row).toMatchObject({ source: "news", unread: true, needsAnswer: false });
  expect((await stores.inbox.get(EDITOR, row?.id ?? ""))?.messages).toMatchObject([
    {
      author: "Dipper",
      offer: { label: "See templates", page: "/new" },
      picture: { name: TEMPLATE },
    },
  ]);
});

it("leaves news that was put away in Done, even when a pass was cut short", async () => {
  await hadAllBut(TEMPLATE);
  const cut = { ...stores.news, add: async () => Promise.reject(new Error("Killed")) };
  await pass("2026-12-28", { news: cut }).catch(() => undefined);
  const [row] = await stores.inbox.list(EDITOR);
  await stores.inbox.mark(EDITOR, { id: row?.id ?? "", done: true });
  expect(await pass()).toBe(1);
  expect(await pass()).toBe(0);
  expect(await stores.inbox.list(EDITOR)).toMatchObject([{ done: true, unread: false }]);
});

it("doesn't send news Help no longer shows", async () => {
  await hadAllBut(TEMPLATE);
  expect(await pass("2027-02-01")).toBe(0);
  expect(await subjects(EDITOR)).toEqual([]);
});
