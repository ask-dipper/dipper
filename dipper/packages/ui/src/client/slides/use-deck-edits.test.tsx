// When hand edits are saved, and which deck shows while they are.
import type { Slides } from "@dipper/core/browser";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { useDeckEdits } from "./use-deck-edits.ts";

afterEach(cleanup);

const deck = (title: string): Slides => ({
  version: 1,
  slides: [{ id: "s1", title, elements: [] }],
});
const pause = async () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 400));
  });

it("keeps an edit on the page until its save ends, though a later one came to nothing", async () => {
  const saving = Promise.withResolvers<undefined>();
  const save = vi.fn(async (): Promise<void> => saving.promise);
  const saved = deck("Old");
  const { result } = renderHook(() => useDeckEdits(saved, save));
  act(() => {
    result.current.commit(() => deck("New"));
  });
  await pause();
  expect(save).toHaveBeenCalledTimes(1);
  // A letter typed and taken back while that save runs.
  act(() => {
    result.current.commit(() => deck("New!"));
    result.current.commit(() => deck("New"));
  });
  await pause();
  expect(result.current.deck.slides[0]?.title).toBe("New");
  await act(async () => {
    saving.resolve(undefined);
    await saving.promise;
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(result.current.deck).toBe(saved);
});
