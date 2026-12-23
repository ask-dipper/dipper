// A fake Cube that one test file shares: the file's own hooks start it, empty it, and close it.
import { afterAll, beforeAll, beforeEach } from "bun:test";
import type { Context } from "../command.ts";
import { contextIn } from "../commands/client-repo.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";

export interface StartedCube extends FakeCube {
  /** The context of a person in ACCESS, running a command from the CLI in this repo on this Cube. */
  readonly as: (email: string, repoDir: string) => Context;
}

/**
 * A fake Cube for the file's tests, started before them and closed after. Before each test, its
 * queued replies, queries, and /meta reads are cleared before any optional setup runs.
 * Read the returned Cube only inside a hook or a test.
 */
export function fakeCube(setup?: (cube: FakeCube) => void): StartedCube {
  let started: FakeCube | undefined;
  const fake = (): FakeCube => {
    if (started === undefined) {
      throw new Error("The fake Cube starts in beforeAll.");
    }
    return started;
  };
  beforeAll(async () => {
    started = await startFakeCube();
  });
  afterAll(() => {
    fake().close();
  });
  beforeEach(() => {
    const cube = fake();
    cube.replies.length = 0;
    cube.queries.length = 0;
    cube.metaReads.length = 0;
    cube.draftMembers.clear();
    setup?.(cube);
  });
  return {
    get cube() {
      return fake().cube;
    },
    get members() {
      return fake().members;
    },
    get draftMembers() {
      return fake().draftMembers;
    },
    get cubeMeta() {
      return fake().cubeMeta;
    },
    get cubeWording() {
      return fake().cubeWording;
    },
    get replies() {
      return fake().replies;
    },
    get queries() {
      return fake().queries;
    },
    get metaReads() {
      return fake().metaReads;
    },
    close: () => {
      fake().close();
    },
    as: (email, repoDir) => contextIn(repoDir, email, fake().cube),
  };
}

/** A /load reply. Its members are named with their titles: each measure a number, each dimension a string. */
export function cubeReply(
  data: Record<string, unknown>[],
  {
    measures = {},
    dimensions = {},
  }: { measures?: Record<string, string>; dimensions?: Record<string, string> } = {},
): Record<string, unknown> {
  const typed = (titles: Record<string, string>, type: string) =>
    Object.fromEntries(Object.entries(titles).map(([name, title]) => [name, { type, title }]));
  return {
    annotation: {
      measures: typed(measures, "number"),
      dimensions: typed(dimensions, "string"),
      timeDimensions: {},
    },
    data,
  };
}
