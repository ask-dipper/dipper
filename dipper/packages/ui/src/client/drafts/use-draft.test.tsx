// Tests for how a draft's edits report a refusal to the page that made them.
import type { PlainOp } from "@dipper/core/browser";
import { act, render, renderHook } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { useLayoutEffect, type ReactNode } from "react";
import { ApiError } from "../api.ts";
import { draftView } from "../../../test/client/fake-api.ts";
import { useDraft, type DraftCalls } from "./use-draft.ts";

const OP: PlainOp = { op: "component.remove", id: "b1" };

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

it("says when an edit is refused", async () => {
  const refuse = async (): Promise<never> => Promise.reject(new ApiError("Not allowed."));
  const api: DraftCalls = {
    getDraft: refuse,
    undoChange: refuse,
    editApp: vi.fn(refuse),
    publishDraft: refuse,
    publishWithDrafts: refuse,
    discardDraft: refuse,
  };
  const options = { api, app: "notes", start: undefined, editor: false, onEnd: () => undefined };
  const { result } = renderHook(() => useDraft(options));
  await act(async () => {
    await result.current.actions.edit(OP);
  });
  expect(api.editApp).toHaveBeenCalledWith("notes", [OP]);
  expect(result.current.actions.problem).toBe("Not allowed.");
});

it("sends an edit made as the page closes", () => {
  const never = async (): Promise<never> => new Promise(() => undefined);
  const editApp = vi.fn(never);
  const api: DraftCalls = {
    getDraft: never,
    undoChange: never,
    editApp,
    publishDraft: never,
    publishWithDrafts: never,
    discardDraft: never,
  };
  const options = { api, app: "notes", start: undefined, editor: false, onEnd: () => undefined };
  function Words({ save }: { readonly save: () => void }): ReactNode {
    useLayoutEffect(() => save, [save]);
    return null;
  }
  function Page(): ReactNode {
    const { actions } = useDraft(options);
    const { edit } = actions;
    return <Words save={() => void edit(OP)} />;
  }
  const { unmount } = render(<Page />);
  editApp.mockClear();
  unmount();
  expect(editApp).toHaveBeenCalledWith("notes", [OP]);
});
