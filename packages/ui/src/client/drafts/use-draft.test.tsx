// Tests for how a draft's edits report a refusal to the page that made them.
import type { AppOp } from "@dipper/core/browser";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { ApiError } from "../api.ts";
import { useDraft, type DraftCalls } from "./use-draft.ts";

const OP: AppOp = { op: "document.block.remove", id: "b1" };

it("sends a batch of one as a single edit, and says when it is refused", async () => {
  const refuse = async (): Promise<never> => Promise.reject(new ApiError("Not allowed."));
  const editAppBatch = vi.fn(refuse);
  const api: DraftCalls = {
    getDraft: refuse,
    undoChange: refuse,
    editApp: vi.fn(refuse),
    publishDraft: refuse,
    discardDraft: refuse,
    editAppBatch,
  };
  const options = { api, app: "notes", start: undefined, editor: false, onEnd: () => undefined };
  const { result } = renderHook(() => useDraft(options));
  await act(async () => {
    expect(await result.current.actions.editBatch?.([OP])).toBe(false);
  });
  expect(api.editApp).toHaveBeenCalledWith("notes", OP);
  expect(editAppBatch).not.toHaveBeenCalled();
  expect(result.current.actions.problem).toBe("Not allowed.");
});
