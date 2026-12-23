// One run of everything the pass store does, for tests: the unit test checks what the store in
// memory answers, and the stack test checks that Postgres answers the same.
import type { PassRecord, PassStore } from "./pass-store.ts";

const MINUTE = 60_000;

interface PassAnswers {
  readonly leases: Readonly<
    Record<"first" | "meanwhile" | "other" | "afterwards" | "afterExpiry", boolean>
  >;
  readonly held: string[];
  readonly stillHeld: string[];
  readonly heldAfterExpiry: string[];
  readonly going: PassRecord[];
  readonly passes: PassRecord[];
}

/** Two holders take turns at a lease, and two passes start, work, fail, and work again. */
export async function playPasses(passes: PassStore): Promise<PassAnswers> {
  const first = await passes.claim("pass:alerts", "server", MINUTE);
  const meanwhile = await passes.claim("pass:alerts", "cli", MINUTE);
  const other = await passes.claim("alert:1", "cli", MINUTE);
  const held = await passes.held();
  // Only the holder can renew a lease or let it go.
  await passes.renew("pass:alerts", "cli", -MINUTE);
  await passes.release("pass:alerts", "cli");
  const stillHeld = await passes.held();
  await passes.release("pass:alerts", "server");
  const afterwards = await passes.claim("pass:alerts", "cli", MINUTE);
  // A holder that died stops renewing, and its lease runs out.
  await passes.renew("pass:alerts", "cli", -MINUTE);
  const heldAfterExpiry = await passes.held();
  const afterExpiry = await passes.claim("pass:alerts", "server", MINUTE);

  await passes.started("retention", "2026-11-18T12:00:00.000Z");
  const going = await passes.list();
  const at = (minute: number, second: number): string =>
    `2026-11-18T12:0${String(minute)}:0${String(second)}.000Z`;
  await passes.ended("retention", {
    startedAt: at(0, 0),
    endedAt: at(0, 1),
    ok: true,
    acted: true,
    error: undefined,
  });
  await passes.started("retention", at(1, 0));
  await passes.ended("retention", {
    startedAt: at(1, 0),
    endedAt: at(1, 2),
    ok: false,
    acted: false,
    error: "DatabaseError",
  });
  await passes.started("alerts", at(1, 0));
  await passes.started("retention", at(2, 0));
  await passes.ended("retention", {
    startedAt: at(2, 0),
    endedAt: at(2, 1),
    ok: true,
    acted: false,
    error: undefined,
  });
  return {
    leases: { first, meanwhile, other, afterwards, afterExpiry },
    held,
    stillHeld,
    heldAfterExpiry,
    going,
    passes: await passes.list(),
  };
}

export const PASS_ANSWERS: PassAnswers = {
  leases: { first: true, meanwhile: false, other: true, afterwards: true, afterExpiry: true },
  held: ["alert:1", "pass:alerts"],
  stillHeld: ["alert:1", "pass:alerts"],
  heldAfterExpiry: ["alert:1"],
  going: [
    {
      pass: "retention",
      startedAt: "2026-11-18T12:00:00.000Z",
      endedAt: null,
      succeededAt: null,
      actedAt: null,
      error: null,
      errorAt: null,
    },
  ],
  passes: [
    {
      pass: "alerts",
      startedAt: "2026-11-18T12:01:00.000Z",
      endedAt: null,
      succeededAt: null,
      actedAt: null,
      error: null,
      errorAt: null,
    },
    {
      pass: "retention",
      startedAt: "2026-11-18T12:02:00.000Z",
      endedAt: "2026-11-18T12:02:01.000Z",
      succeededAt: "2026-11-18T12:02:00.000Z",
      actedAt: "2026-11-18T12:00:00.000Z",
      error: "DatabaseError",
      errorAt: "2026-11-18T12:01:02.000Z",
    },
  ],
};
