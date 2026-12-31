// What context.upgrade.preview says still uses old commands, and what it leaves out.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import Type from "typebox";
import { identityIn } from "../access/access.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { RoutineView } from "../routines/schema.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo, logOf } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { fakeRunner } from "../test/routines.ts";
import { References } from "./context-references.ts";

const fake = salesCube();
/** Omar is a developer in finance and marketing. */
const OMAR = "omar@acme.com";
const MAYA = "maya@acme.com";
const SECRET = "Project Falcon";

const Preview = Type.Object({
  revision: Type.String(),
  problems: Type.Array(Type.Unknown()),
  references: References,
});

async function setup() {
  const repoDir = await clientRepo(true);
  const stores = memoryStores((error) => {
    throw error;
  });
  const as = async (email: string): Promise<Context> => ({
    ...fake.as(OMAR, repoDir),
    ...stores,
    ...identityIn(await readFile(join(repoDir, "access.yaml"), "utf8"), email),
    routineRunner: fakeRunner(),
  });
  const skill = async (name: string, body: string, fields = ""): Promise<void> => {
    await mkdir(join(repoDir, "skills", name), { recursive: true });
    const text = `---\nname: ${name}\ndescription: Guidance.\n${fields}---\n\n${body}\n`;
    await writeFile(join(repoDir, "skills", name, "SKILL.md"), text);
  };
  const routine = async (email: string, prompt: string): Promise<string> => {
    const input = { name: SECRET, schedule: "0 9 * * 1", prompt };
    return answer(RoutineView, await runCommand("routine.create", input, await as(email))).id;
  };
  const preview = async (routines: Context["routines"] = stores.routines) =>
    answer(
      Preview,
      await runCommand("context.upgrade.preview", {}, { ...(await as(OMAR)), routines }),
    );
  return { repoDir, stores, as, skill, routine, preview };
}

it("names each shared skill and what it uses, never what it says, and changes nothing", async () => {
  const { repoDir, skill, preview } = await setup();
  const before = await logOf(repoDir);
  const { revision } = await preview();
  await skill("brief", `1. Call recall about ${SECRET}.\n2. Save it with note.create.`);
  await skill("words", "1. Read terms.yml. 2. Use term.publish and term.remove.");
  const { references, problems, revision: after } = await preview();
  expect(references.found.map(({ kind, id, uses }) => [kind, id, uses])).toEqual([
    ["skill", "brief", "recall"],
    ["skill", "brief", "note.create"],
    ["skill", "words", "term.*"],
    ["skill", "words", "terms.yml"],
  ]);
  expect(JSON.stringify(references)).not.toContain(SECRET);
  expect(references.manual).toContain("scripts");
  // They need a person's review, so they neither block the conversion nor make its preview old.
  expect(problems).toEqual([]);
  expect(after).toBe(revision);
  expect(await logOf(repoDir)).toEqual(before);
});

it("reads an old automatic skill, takes recall only as a command, and leaves out Dipper's own skills", async () => {
  const { skill, preview } = await setup();
  const automatic = "activation: automatic\napplies: { tasks: [edit] }\nsummary: Short.\n";
  await skill("old", "Run `recall` first.", automatic);
  await skill("safety", "List each product recall. We recall them monthly. See keynote.created.");
  const { references } = await preview();
  expect(references.found).toMatchObject([{ id: "old", uses: "recall" }]);
  expect(references.found).toHaveLength(1);
});

it("flags old assembly, preferences set without a title, and every brand command that is gone", async () => {
  const { skill, preview } = await setup();
  await skill(
    "old",
    "Use context.assemble, memory.edit, memory.learn, brand.get, brand.history and brand.publish. Not brand.getaway.",
  );
  const { references } = await preview();
  expect(references.found.map((entry) => entry.uses).toSorted()).toEqual([
    "brand.get",
    "brand.history",
    "brand.publish",
    "context.assemble",
    "memory.edit",
    "memory.learn",
  ]);
  for (const { uses, now } of references.found.filter((entry) => entry.uses.startsWith("brand."))) {
    expect(now).toStartWith(`${uses} is gone.`);
    expect(now).toContain("note");
  }
});

it("says nothing of a skill the person can't open, not even that there is one", async () => {
  const { skill, preview } = await setup();
  const { references: none } = await preview();
  await skill("hidden", "Call recall.", "access: { groups: [owners] }\n");
  expect((await preview()).references).toEqual(none);
});

it("finds a workspace routine they look after, and never opens anyone's own", async () => {
  const { stores, as, routine, preview } = await setup();
  const shared = await routine(OMAR, `Call recall about ${SECRET}.`);
  const own = await routine(OMAR, "Call recall.");
  const mayas = await routine(MAYA, "Call recall.");
  const give = { id: shared, role: "viewer", groups: ["finance"] };
  expect(await runCommand("routine.transfer", give, await as(OMAR))).toMatchObject({ ok: true });

  const opened: string[] = [];
  const routines = {
    ...stores.routines,
    get: async (id: string) => {
      opened.push(id);
      return stores.routines.get(id);
    },
  };
  const { references } = await preview(routines);
  expect(references.found).toMatchObject([{ kind: "routine", id: shared, uses: "recall" }]);
  expect(references.found).toHaveLength(1);
  expect(opened).toEqual([shared]);
  const said = JSON.stringify(references);
  for (const hidden of [own, mayas, SECRET]) {
    expect(said).not.toContain(hidden);
  }
});

it("still previews when routines can't be read, and says to check them", async () => {
  const { stores, as, routine, preview } = await setup();
  const id = await routine(OMAR, "Call recall.");
  await runCommand("routine.transfer", { id, role: "viewer", groups: ["finance"] }, await as(OMAR));
  const get = async () => Promise.reject(new Error("The database is down."));
  const { references } = await preview({ ...stores.routines, get });
  expect(references.found).toEqual([]);
  expect(references.manual).toContain("couldn't be read");
});
