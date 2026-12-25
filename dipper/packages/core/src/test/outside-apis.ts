// A client repo with connections, for tests of functions that reach outside APIs. A stand-in plays
// the outside API, and another the sandbox, so nothing real is ever asked.
import { expect } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Surface } from "../calls/caller.ts";
import type { Envelope } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { openDraftStores } from "../commands/draft.ts";
import { memoryChanges } from "../connections/changes.ts";
import type { ApiRequest } from "../connections/schema.ts";
import { connectionsOver, type Connections } from "../connections/service.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { returnedFixture } from "../functions/fixtures.ts";
import { FunctionResult, type Proposed } from "../functions/schema.ts";
import { sealedRecords } from "../keychain/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { runCommand } from "../registry.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { clientRepo, contextIn } from "./client-repo.ts";
import { answer } from "./result.ts";

const WEB: Surface = { name: "web", via: "session" };
export const CHAT = { name: "chat" } as const;
export const SCHEDULE = { name: "schedule" } as const;

interface World {
  readonly asked: Request[];
  reply: (request: Request) => Response;
  requests: readonly object[];
  told: string;
}

interface Apis {
  readonly keychain: ReturnType<typeof memoryKeychain>;
  readonly world: World;
  readonly connections: (secret?: string) => Connections;
  readonly outsideChanges: ReturnType<typeof memoryChanges>;
  readonly as: (person: string, more?: Partial<Context>) => Context;
  readonly run: (
    person: string,
    name: string,
    input: object,
    more?: Partial<Context>,
  ) => Promise<Envelope>;
  readonly publish: (name: string, source: string) => Promise<void>;
}

export async function outsideApis(): Promise<Apis> {
  const repoDir = await clientRepo(true);
  const keychain = memoryKeychain();
  const draftStores = openDraftStores(memoryDrafts);
  const outsideChanges = memoryChanges();
  /** What the outside API was asked, what it answers, and what the function asks Dipper. */
  const world: World = {
    asked: [],
    reply: () => Response.json({ data: [] }),
    requests: [{ connection: "mail", path: "/campaigns" }],
    /** What the function was told of its last request. */
    told: "",
  };
  const connections = (secret = "a secret only this test uses, 32 chars") =>
    connectionsOver(sealedRecords(keychain, sealWith(secret)), async (url, init) => {
      const request = new Request(url, init);
      world.asked.push(request);
      return Promise.resolve(world.reply(request));
    });
  const sandbox = fakeSandbox(async (side) => {
    // function.draft only loads the function, and doesn't run it.
    if (!((await side.read()) ?? "").includes('"check":true')) {
      for (const request of world.requests) {
        side.write(callLine("connection.request", request));
        world.told = (await side.read()) ?? "";
      }
    }
    side.write(doneLine({ answer: JSON.stringify(returnedFixture()) }));
  });
  /** One of the repo's people: ana and li are editors, omar a developer, maya an admin. */
  const as = (person: string, more: Partial<Context> = {}): Context => ({
    ...contextIn(repoDir, `${person}@acme.com`, { apiUrl: "http://localhost:1", secret: "test" }),
    surface: WEB,
    connections: connections(),
    ...{ draftStores, outsideChanges, sandbox },
    ...more,
  });
  return {
    ...{ keychain, world, connections, outsideChanges, as },
    run: async (
      person: string,
      name: string,
      input: object,
      more?: Partial<Context>,
    ): Promise<Envelope> => runCommand(name, input, as(person, more)),
    publish: async (name: string, source: string): Promise<void> => {
      await mkdir(join(repoDir, "functions"), { recursive: true });
      await writeFile(join(repoDir, "functions", `${name}.py`), source);
    },
  };
}

/** Matches a text that holds this one. */
export const containing = (text: string): unknown => expect.stringContaining(text);

export const said = (envelope: Envelope): string =>
  envelope.ok ? "It ran." : `${envelope.error.code}: ${envelope.error.message}`;

/** A connection that makes changes, a function that pauses ads through it, and three ads it pauses. */
export const ADS = {
  connection: "ads",
  title: "Ads",
  url: "https://api.ads.example/v1",
  key: "a-made-up-ads-key",
  changes: true,
};
export const PAUSE = `"""Pauses ads that lose money."""
import dipper

def run():
    dipper.http("ads").patch("/ads/1", json={"status": "PAUSED"})
`;
export const pauseAd = (id: number): ApiRequest => ({
  ...{ connection: "ads", method: "PATCH", path: `/ads/${String(id)}` },
  json: { status: "PAUSED" },
});

interface AdsApis extends Apis {
  /** What function.run says the function would change now. */
  readonly shown: () => Promise<Proposed>;
  /** Each request the ad tool got. */
  readonly sent: () => string[];
}

export async function adsApis(): Promise<AdsApis> {
  const apis = await outsideApis();
  await apis.publish("pause", PAUSE);
  await apis.run("omar", "connection.save", ADS);
  apis.world.requests = [pauseAd(1), pauseAd(2), pauseAd(3)];
  return {
    ...apis,
    shown: async (): Promise<Proposed> => {
      const reply = await apis.run(
        "omar",
        "function.run",
        { name: "workspace.pause" },
        { surface: CHAT },
      );
      const { changes } = answer(FunctionResult, reply);
      if (changes === undefined) {
        throw new Error("It makes no changes.");
      }
      return changes;
    },
    sent: (): string[] => apis.world.asked.map(({ method, url }) => `${method} ${url}`),
  };
}
