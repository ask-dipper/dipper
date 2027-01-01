// Tests for how a draft's edits report a refusal to the page that made them.
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { draftView } from "../../../test/client/fake-api.ts";
import { useDraft, type DraftCalls } from "./use-draft.ts";

it("lets a slow draft read finish before refreshing again", async () => {
  const next = draftView({ id: "notes", title: "Notes", layout: [] });
  const pending = Promise.withResolvers<typeof next>();
  const never = async (): Promise<never> => new Promise(() => undefined);
  const api: DraftCalls = {
    getDraft: vi.fn(async () => pending.promise),
    undoChange: never,
    editApp: never,
    publishDraft: never,
    publishWithDrafts: never,
    discardDraft: never,
  };
  const { result, unmount } = renderHook(() =>
    useDraft({ api, app: "notes", start: undefined, editor: true, onEnd: () => undefined }),
  );
  const focus = () => window.dispatchEvent(new Event("focus"));
  focus();
  focus();
  expect(api.getDraft).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve(next);
    await pending.promise;
  });
  expect(result.current.view).toEqual(next);
  await act(async () => {
    focus();
    await pending.promise;
  });
  expect(api.getDraft).toHaveBeenCalledTimes(2);
  unmount();
});
