// CSV files in a message (concept/data-stack.md#seeds): the server keeps each file, the AI model is
// sent only a note of its header and first rows, the history names the file without its rows, and
// dbt.seed.draft reads the whole file by its ID.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderFiles } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import type { CsvFile } from "../browser.ts";
import { FileRefused } from "./csv-files.ts";
import { answerAfter, calls, runs, testAgent, toolTexts } from "../test/fixtures.ts";
import { messageText } from "../conversations/shown.ts";

const shared = sharedRepoAndCube();

const DEV = "dev@acme.com";

/** Made-up stores, one per row, more than the note shows. */
const ROWS = Array.from({ length: 40 }, (_row, at) => `s${String(at)},north`);
const TEXT = `store,region\n${ROWS.join("\n")}\n`;

const csvFile = (text: string = TEXT, name = "stores.csv"): CsvFile => ({
  name,
  base64: Buffer.from(text).toString("base64"),
});

interface Sent {
  readonly text: string;
  readonly files?: readonly CsvFile[];
}

/** The agent on a fresh data folder, or none, playing the script. */
async function agentWith(responses: FauxResponseStep[], kept = true) {
  const dataDir = kept ? await mkdtemp(join(tmpdir(), "dipper-agent-data-")) : undefined;
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses,
    ...(dataDir === undefined ? {} : { dataDir }),
  });
  return { agent, dataDir };
}

/** Sends one message as a developer and returns the person's messages the AI model saw. */
async function send(message: Sent) {
  const seen: Message[][] = [];
  const { agent, dataDir } = await agentWith([answerAfter(seen)]);
  const { id } = await agent.create(DEV);
  await agent.send(DEV, id, message);
  await agent.idle(DEV, id);
  const person = (seen.at(-1) ?? []).flatMap((each) => (each.role === "user" ? [each] : []));
  return { agent, id, dataDir, person };
}

/** The ID a file's note names. */
const idIn = (text: string): string => /\nid: ([0-9a-f-]{36})\n/u.exec(text)?.[1] ?? "";

describe("a message with a CSV file", () => {
  it("sends the AI model the file's header and first rows, never the rest", async () => {
    const { agent, id, dataDir, person } = await send({
      text: "Keep this",
      files: [csvFile()],
    });
    const [message] = person;
    const content = message?.content;
    expect(Array.isArray(content) ? content.map((block) => block.type) : []).toEqual([
      "text",
      "text",
    ]);
    const note = messageText(message?.content ?? "");
    expect(note).toContain("Keep this");
    expect(note).toContain("name: stores.csv");
    expect(note).toContain(`bytes: ${String(Buffer.byteLength(TEXT))}`);
    expect(note).toContain("rows: 40, besides the header");
    expect(note).toContain("header: store,region");
    expect(note).toContain("s0,north\ns1,north\ns2,north\ns3,north\ns4,north\n</attached-file>");
    expect(note).not.toContain("s5,north");
    // The server keeps the whole file, for them in this conversation alone.
    const files = folderFiles(join(dataDir ?? "", "attached-files"));
    expect(await files.read(idIn(note), { conversation: id, person: DEV })).toMatchObject({
      name: "stores.csv",
      text: TEXT,
    });
    await agent.close();
  });

  it("names the file in the history without its rows, and titles a file alone by its name", async () => {
    const { agent, id } = await send({ text: "", files: [csvFile()] });
    const detail = await agent.get(DEV, id);
    expect(detail?.title).toBe("stores.csv");
    expect(detail?.history[0]).toEqual({
      type: "person",
      text: "",
      files: [{ name: "stores.csv", bytes: Buffer.byteLength(TEXT) }],
    });
    expect(JSON.stringify(detail)).not.toContain("s0,north");
    await agent.close();
  });

  it("lets dbt.seed.draft read the whole file by its ID", async () => {
    const seen: Message[][] = [];
    const draft: FauxResponseStep = (context) => {
      const file = idIn(context.messages.map((each) => messageText(each.content)).join("\n"));
      return runs(
        "dbt.seed.draft",
        {
          seed: "store_regions",
          description: "One store's region.",
          file,
          columns: [
            { name: "store", type: "varchar", description: "The store.", pii: false },
            { name: "region", type: "varchar", description: "Its region.", pii: false },
          ],
        },
        "draft",
      );
    };
    const { agent } = await agentWith([
      calls("run_command", { command: "command.describe", input: { name: "dbt.seed.draft" } }),
      draft,
      answerAfter(seen),
      calls("run_command", { command: "command.describe", input: { name: "dbt.seed.edit" } }),
      runs(
        "dbt.seed.edit",
        {
          seed: "store_regions",
          op: { kind: "update", match: { store: "s39" }, values: { region: "south" } },
        },
        "correct",
      ),
      runs(
        "dbt.seed.edit",
        {
          seed: "store_regions",
          op: { kind: "add", identity: ["store"], values: { store: "s40", region: "east" } },
        },
        "append",
      ),
      runs(
        "dbt.seed.edit",
        {
          seed: "store_regions",
          op: { kind: "update", match: { region: "north" }, values: { region: "east" } },
        },
        "ambiguous",
      ),
      answerAfter(seen),
    ]);
    const { id } = await agent.create(DEV);
    await agent.send(DEV, id, { text: "Keep this as a seed", files: [csvFile()] });
    await agent.idle(DEV, id);
    const result = toolTexts(seen.at(-1) ?? []).at(-1) ?? "";
    expect(result).toContain('"rows":40');
    expect(result).toContain('"version":1');
    expect(result).not.toContain("s39");
    await agent.send(DEV, id, {
      text: "Change store s39 to south, add s40 in east, and change the north store to east.",
    });
    await agent.idle(DEV, id);
    const edited = toolTexts(seen.at(-1) ?? []).join("\n");
    expect(edited).toContain('"before":{"region":"north"}');
    expect(edited).toContain('"version":3');
    expect(edited).toContain("39 rows match");
    expect(edited).not.toContain("s38");
    await agent.close();
  });
});

describe("CSV files the agent refuses", () => {
  /** The message the agent refused the files with, or undefined when it took them. */
  const refusal = async (files: readonly CsvFile[], kept = true): Promise<string | undefined> => {
    const { agent } = await agentWith([], kept);
    const { id } = await agent.create(DEV);
    const error: unknown = await agent.send(DEV, id, { text: "Keep this", files }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    await agent.close();
    return error instanceof FileRefused ? error.message : undefined;
  };

  it("refuses a file over the cap, one that isn't UTF-8, and one that isn't CSV", async () => {
    const big = csvFile(`a\n${"x".repeat(2_000_000)}\n`);
    expect(await refusal([big])).toContain("over 2,000,000 bytes");
    const latin = { name: "old.csv", base64: Buffer.from([0x61, 0x0a, 0xe9]).toString("base64") };
    expect(await refusal([latin])).toContain("isn't text");
    expect(await refusal([csvFile('a,b\n"never closes,1\n')])).toContain("doesn't read as CSV");
    expect(await refusal([csvFile("a,b\n")])).toContain("a header row, then");
  });

  it("refuses a third file, and any file where there is nowhere to keep it", async () => {
    const three = [csvFile(), csvFile(), csvFile()];
    expect(await refusal(three)).toBe("A message holds up to 2 CSV files.");
    expect(await refusal([csvFile()], false)).toBe(
      "This Dipper has nowhere to keep attached files.",
    );
  });
});
