// @vitest-environment happy-dom
import type { DraftView } from "@dipper/core/browser";
import { act, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiError } from "../api.ts";
import { appSummary, draftView, fakeApi } from "../../../test/client/fake-api.ts";
import { useDraft, type DraftCalls } from "./use-draft.ts";

function draft(id: string, version = 1): DraftView {
  return draftView(
    { id, title: id, layout: [] },
    {
      version,
      changes: [
        { id: "change", by: "sam@acme.com", at: "2026-11-10T17:30:00.000Z", summary: "Change" },
      ],
    },
  );
}

it.each(["draft", "not found"])(
  "ignores a previous app's poll that returns %s",
  async (outcome) => {
    const reply = Promise.withResolvers<DraftView>();
    const getDraft = vi.fn<DraftCalls["getDraft"]>().mockReturnValue(reply.promise);
    const api = fakeApi({ getDraft });
    const onEnd = vi.fn();
    const { result, rerender } = renderHook(
      ({ app, start }) => useDraft({ api, app, start, editor: true, onEnd }),
      {
        initialProps: { app: "first", start: draft("first") },
      },
    );
    fireEvent.focus(window);
    expect(getDraft).toHaveBeenCalledWith("first");
    const next = draft("second");
    rerender({ app: "second", start: next });
    await act(async () => {
      const missing = new ApiError("No draft", { code: "not_found" });
      if (outcome === "draft") {
        reply.resolve(draft("first", 4));
      } else {
        reply.reject(missing);
      }
      await reply.promise.catch((error: unknown) => {
        if (error !== missing) {
          throw error;
        }
      });
    });
    expect(result.current.view).toBe(next);
    expect(onEnd).not.toHaveBeenCalled();
  },
);

it("refreshes the starting draft when the same app receives a new one", () => {
  const onEnd = vi.fn();
  const api = fakeApi({});
  const { result, rerender } = renderHook(
    ({ start }) => useDraft({ api, app: "sales", start, editor: true, onEnd }),
    {
      initialProps: { start: draft("sales") },
    },
  );
  const updated = draft("sales", 5);
  rerender({ start: updated });
  expect(result.current.view).toBe(updated);
});

const titled = (title: string) => ({
  op: "component.update" as const,
  id: "sales",
  set: { title },
});

it("does not send an undo while a change is in progress", async () => {
  const reply = Promise.withResolvers<DraftView>();
  const editApp = vi.fn<DraftCalls["editApp"]>().mockReturnValue(reply.promise);
  const undoChange = vi.fn<DraftCalls["undoChange"]>().mockResolvedValue(draft("sales", 3));
  const start = draft("sales");
  const api = fakeApi({ editApp, undoChange });
  const onEnd = vi.fn();
  const { result } = renderHook(() => useDraft({ api, app: "sales", start, editor: true, onEnd }));
  await act(async () => {
    void result.current.actions.edit(titled("Edited sales"));
    result.current.actions.undoLast();
    result.current.actions.undo("change");
    await Promise.resolve();
  });
  expect(result.current.actions.busy).toBe(true);
  expect(undoChange).not.toHaveBeenCalled();
  await act(async () => {
    reply.resolve(draft("sales", 2));
    await reply.promise;
  });
  expect(result.current.actions.busy).toBe(false);
  act(() => {
    result.current.actions.undoLast();
  });
  await waitFor(() => {
    expect(result.current.view?.version).toBe(3);
  });
  expect(undoChange).toHaveBeenCalledOnce();
});

it("sends a second, different edit after the one in flight", async () => {
  const reply = Promise.withResolvers<DraftView>();
  const editApp = vi
    .fn<DraftCalls["editApp"]>()
    .mockReturnValueOnce(reply.promise)
    .mockResolvedValueOnce(draft("sales", 3));
  const start = draft("sales");
  const api = fakeApi({ editApp });
  const onEnd = vi.fn();
  const { result } = renderHook(() => useDraft({ api, app: "sales", start, editor: true, onEnd }));
  let sent: Promise<void> | undefined;
  await act(async () => {
    void result.current.actions.edit(titled("First"));
    sent = result.current.actions.edit(titled("Second"));
    await Promise.resolve();
  });
  expect(editApp).toHaveBeenCalledOnce();
  expect(result.current.actions.busy).toBe(true);
  await act(async () => {
    reply.resolve(draft("sales", 2));
    await sent;
  });
  expect(editApp.mock.calls).toEqual([
    ["sales", titled("First")],
    ["sales", titled("Second")],
  ]);
  expect(result.current.view?.version).toBe(3);
  expect(result.current.actions.busy).toBe(false);
  expect(result.current.actions.problem).toBeUndefined();
});

it.each(["publish", "discard"] as const)(
  "sends one %s, and refuses an edit while it runs with a problem shown",
  async (operation) => {
    const reply = Promise.withResolvers<undefined>();
    const editApp = vi.fn<DraftCalls["editApp"]>();
    const publishDraft = vi.fn<DraftCalls["publishDraft"]>().mockImplementation(async () => {
      await reply.promise;
      return { app: appSummary("sales", "Sales"), message: "Published." };
    });
    const discardDraft = vi.fn<DraftCalls["discardDraft"]>().mockReturnValue(reply.promise);
    const api = fakeApi({ editApp, publishDraft, discardDraft });
    const onEnd = vi.fn();
    const start = draft("sales");
    const { result } = renderHook(() =>
      useDraft({ api, app: "sales", start, editor: true, onEnd }),
    );
    await act(async () => {
      result.current.actions[operation]();
      result.current.actions[operation]();
      await result.current.actions.edit(titled("Late"));
    });
    expect(editApp).not.toHaveBeenCalled();
    expect(result.current.actions.problem).toMatch(/published or discarded/);
    await act(async () => {
      reply.resolve(undefined);
      await reply.promise;
    });
    await waitFor(() => {
      expect(onEnd).toHaveBeenCalledOnce();
    });
    expect(publishDraft.mock.calls.length + discardDraft.mock.calls.length).toBe(1);
  },
);

it.each(["publish", "discard"] as const)(
  "reads a new draft after %s without remounting",
  async (operation) => {
    const start = draft("sales");
    const recreated = draft("sales", 3);
    const onEnd = vi.fn();
    const api = fakeApi({
      getDraft: vi.fn<DraftCalls["getDraft"]>().mockResolvedValue(recreated),
      publishDraft: vi.fn<DraftCalls["publishDraft"]>().mockResolvedValue({
        app: appSummary("sales", "Sales"),
        message: "Published.",
      }),
      discardDraft: vi.fn<DraftCalls["discardDraft"]>().mockResolvedValue(undefined),
    });
    const { result } = renderHook(() =>
      useDraft({ api, app: "sales", start, editor: true, onEnd }),
    );
    act(() => {
      result.current.actions[operation]();
    });
    await waitFor(() => {
      expect(onEnd).toHaveBeenCalledOnce();
      expect(result.current.view).toBeUndefined();
    });
    fireEvent.focus(window);
    await waitFor(() => {
      expect(result.current.view).toBe(recreated);
    });
  },
);

it("discards the version the person saw, and shows a draft that changed since instead", async () => {
  const start = draft("sales");
  const moved = draft("sales", 2);
  const discardDraft = vi
    .fn<DraftCalls["discardDraft"]>()
    .mockRejectedValueOnce(new ApiError("The draft changed.", { code: "conflict" }))
    .mockResolvedValue(undefined);
  const api = fakeApi({
    discardDraft,
    getDraft: vi.fn<DraftCalls["getDraft"]>().mockResolvedValue(moved),
  });
  const onEnd = vi.fn();
  const { result } = renderHook(() => useDraft({ api, app: "sales", start, editor: true, onEnd }));
  act(() => {
    result.current.actions.discard();
  });
  await waitFor(() => {
    expect(result.current.actions.problem).toBe(
      "The draft changed since you looked. Check it, then discard again.",
    );
  });
  expect(discardDraft).toHaveBeenCalledWith("sales", 1);
  expect(result.current.view).toBe(moved);
  expect(onEnd).not.toHaveBeenCalled();
  act(() => {
    result.current.actions.discard();
  });
  await waitFor(() => {
    expect(onEnd).toHaveBeenCalledWith({ how: "discarded" });
  });
  expect(discardDraft).toHaveBeenLastCalledWith("sales", 2);
});
