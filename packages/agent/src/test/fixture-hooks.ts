// For this package's tests: one Acme repo and one test Cube that every test in a file shares. It is
// kept out of fixtures.ts because scripted.ts gives that file to other packages' tests through
// @dipper/agent/testing, and Bun's test hooks are this package's own.
import { contextFor, type Context } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeAll, onTestFinished } from "bun:test";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import {
  testAgent,
  testCube,
  testRepo,
  watchedChat,
  type TestCube,
  type WatchedChat,
} from "./fixtures.ts";

export interface SharedRepoAndCube {
  readonly repoDir: string;
  readonly cube: TestCube;
}

/** Advertise a synthetic Dagster and its lake jobs for chat approval tests.
 * No connection is needed before the person allows the change. */
export function connectedChat({ repoDir, cube }: SharedRepoAndCube): {
  repoDir: string;
  captureContext: (email: string) => Promise<Context>;
} {
  return {
    repoDir,
    captureContext:  async (email: string): Promise<Context> =>
      contextFor(
        {
          repoDir,
          cube: { apiUrl: cube.apiUrl, secret: "test" },
          dagsterUrl: "http://127.0.0.1:1",
          warehouse: { kind: "ducklake" },
          sources: { contract: "unused", settingsDir: "unused", lakeMoves: true },
        },
        email,
        { name: "chat" },
      ),
  };
}

/**
 * Starts a test Cube before the file's tests and closes it after them. Read it only inside a hook
 * or a test.
 */
export function sharedCube(): TestCube {
  let started: TestCube | undefined;
  beforeAll(async () => {
    started = await testCube();
  });
  afterAll(() => {
    started?.close();
  });
  const current = (): TestCube => {
    if (started === undefined) {
      throw new Error("The shared Cube is started in beforeAll.");
    }
    return started;
  };
  return {
    get apiUrl() {
      return current().apiUrl;
    },
    get queries() {
      return current().queries;
    },
    get cancelled() {
      return current().cancelled;
    },
    close: () => {
      current().close();
    },
  };
}

/**
 * Makes the repo and starts the Cube before the file's tests, then runs `setup` on the repo, and
 * closes the Cube after them. Read the two only inside a hook or a test.
 */
export function sharedRepoAndCube(setup?: (repoDir: string) => Promise<void>): SharedRepoAndCube {
  let made: SharedRepoAndCube | undefined;
  beforeAll(async () => {
    made = { repoDir: await testRepo(), cube: await testCube() };
    await setup?.(made.repoDir);
  });
  afterAll(() => {
    made?.cube.close();
  });
  const current = (): SharedRepoAndCube => {
    if (made === undefined) {
      throw new Error("The shared repo and Cube are made in beforeAll.");
    }
    return made;
  };
  return {
    get repoDir() {
      return current().repoDir;
    },
    get cube() {
      return current().cube;
    },
  };
}

/** The system entries the AI model is sent for one message, as text. */
export async function systemText(
  shared: SharedRepoAndCube,
  email = "sam@acme.com",
): Promise<string> {
  const seen: Message[][] = [];
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [
      (context) => {
        seen.push(context.messages);
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  const { id } = await agent.create(email);
  await agent.send(email, id, { text: "Hi" });
  await agent.idle(email, id);
  await agent.close();
  const system = (seen.at(-1) ?? []).filter((message) => message.role === "system");
  return JSON.stringify(system);
}

/** A chat the person has open (watchedChat), closed when the test ends, whether it passed or not. */
export async function openChat(
  cube: Pick<TestCube, "apiUrl">,
  email: string,
  responses: FauxResponseStep[],
  options?: Parameters<typeof watchedChat>[3],
): Promise<WatchedChat> {
  const chat = await watchedChat(cube, email, responses, options);
  return { ...chat, close: closeAfterTest(chat.close) };
}

/**
 * Runs `close` when the test ends, whether it passed or not, and returns it run at most once, for
 * a test that closes early.
 */
export function closeAfterTest(close: () => Promise<void>): () => Promise<void> {
  let closed: Promise<void> | undefined;
  const once = async (): Promise<void> => {
    closed ??= close();
    await closed;
  };
  onTestFinished(once);
  return once;
}
