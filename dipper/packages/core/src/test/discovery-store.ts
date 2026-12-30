// What each discovery store must do alike: keep an offer only under the yes it was found under,
// version what is proposed, take one answer, and erase what a no covers.
import { expect } from "bun:test";
import type { DiscoveryTable, Offer, StoredSuggestion } from "../discovery/store.ts";

const W = "00000000-0000-4000-8000-000000000001";
const PRIYA = "00000000-0000-4000-8000-000000000002";
const SAM = "00000000-0000-4000-8000-000000000003";
const YES = "2026-03-01T00:00:00.000Z";
const LATER = "2026-03-31T00:00:00.000Z";

const PATTERN: Offer = {
  ...{ patternKey: "analysis:a:1", kind: "routine", detectedAt: LATER },
  dates: ["2026-03-02", "2026-03-30"],
  proposal: {
    ...{ source: "analysis", count: 5, commands: ["analysis.run"] },
    ...{ subjects: [{ kind: "analysis", id: SAM }], schedule: "Every Monday morning" },
  },
};
const CHOICE: Offer = {
  ...{ patternKey: "choice:split", kind: "preference", detectedAt: LATER, dates: ["2026-03-30"] },
  proposal: {
    ...{ source: "choice", count: 3, category: "split", value: "By channel" },
    conversations: ["c1", "c2", "c3"],
  },
};

async function versions(store: DiscoveryTable): Promise<void> {
  expect(await store.offer(W, PRIYA, PATTERN, YES)).toBeUndefined();
  await store.setConsent(W, PRIYA, { routineSuggestions: true }, YES);
  expect(await store.offer(W, PRIYA, PATTERN, LATER)).toBeUndefined();
  expect(await store.offer(W, PRIYA, PATTERN, YES)).toMatchObject({ version: 1, takenAt: null });
  const more = { ...PATTERN, dates: [...PATTERN.dates, "2026-03-31"] };
  expect(await store.offer(W, PRIYA, more, YES)).toMatchObject({ version: 1, dates: more.dates });
  const daily = { ...PATTERN, proposal: { ...PATTERN.proposal, schedule: "Every day" } };
  expect(await store.offer(W, PRIYA, daily, YES)).toMatchObject({ version: 2 });
  expect(await store.suggestions(W, PRIYA)).toMatchObject([daily]);
  expect(await store.suggestions(W, SAM)).toEqual([]);
}

async function oneAnswer(store: DiscoveryTable): Promise<void> {
  const key = PATTERN.patternKey;
  const yes = { at: LATER, taken: true, version: 2 };
  expect(await store.decide(W, PRIYA, key, { ...yes, version: 1 })).toBe(false);
  const answers = await Promise.all([
    store.decide(W, PRIYA, key, yes),
    store.decide(W, PRIYA, key, yes),
  ]);
  expect(answers.filter(Boolean)).toHaveLength(1);
  await store.reopen(W, PRIYA, key);
  expect(await store.decide(W, PRIYA, key, { ...yes, taken: false })).toBe(true);
  expect(await store.decide(W, PRIYA, key, yes)).toBe(false);
  // More of the same work leaves a no standing.
  expect(await store.offer(W, PRIYA, PATTERN, YES)).toMatchObject({ dismissedAt: LATER });
  // A no can come before anything was kept.
  expect(await store.decide(W, SAM, key, { at: LATER, taken: false })).toBe(true);
  expect(await store.suggestions(W, SAM)).toMatchObject([{ proposal: null, version: 1 }]);
}

async function erasing(store: DiscoveryTable): Promise<void> {
  expect(await store.offer(W, PRIYA, CHOICE, YES)).toBeUndefined();
  await store.setMessageConsent(W, PRIYA, YES);
  expect(await store.messageConsent(W, PRIYA)).toBe(YES);
  expect(await store.offer(W, PRIYA, CHOICE, YES)).toMatchObject(CHOICE);
  // A no to comparing messages leaves the rest alone.
  await store.setMessageConsent(W, PRIYA, null);
  expect(await store.suggestions(W, PRIYA)).toMatchObject([
    { kind: "routine", dates: ["2026-03-02", "2026-03-30"] },
  ]);
  // A no to suggestions covers both.
  await store.setMessageConsent(W, PRIYA, YES);
  await store.offer(W, PRIYA, CHOICE, YES);
  await store.setConsent(W, PRIYA, { routineSuggestions: false }, LATER);
  expect(await store.messageConsent(W, PRIYA)).toBeNull();
  expect(await store.consenting(W)).toEqual([]);
  expect(await store.suggestions(W, PRIYA)).toMatchObject([
    { patternKey: PATTERN.patternKey, proposal: null, dates: [] },
  ]);

  // Forgetting one that was answered keeps only that it was.
  await store.setMessageConsent(W, PRIYA, LATER);
  await store.offer(W, PRIYA, CHOICE, LATER);
  await store.decide(W, PRIYA, CHOICE.patternKey, { at: LATER, taken: true, version: 1 });
  await store.withdraw(W, PRIYA, [CHOICE.patternKey]);
  const rows = await store.suggestions(W, PRIYA);
  expect(rows.find(({ patternKey }) => patternKey === CHOICE.patternKey)).toMatchObject({
    ...{ takenAt: LATER, proposal: null },
  });
}

async function looking(store: DiscoveryTable): Promise<void> {
  await store.setConsent(W, PRIYA, { routineSuggestions: true }, LATER);
  const who = { person: PRIYA, decidedAt: LATER };
  expect(await store.consenting(W)).toEqual([{ ...who, lookedAt: null }]);
  await store.looked(W, PRIYA, LATER);
  expect(await store.consenting(W)).toEqual([{ ...who, lookedAt: LATER }]);
  await store.rollUp("2026-08-01");
}

/** Runs them in turn, and answers with what the store still holds, which is nothing. */
export async function checkDiscoveryStore(store: DiscoveryTable): Promise<StoredSuggestion[]> {
  await versions(store);
  await oneAnswer(store);
  await erasing(store);
  await looking(store);
  return store.suggestions(W, PRIYA);
}
