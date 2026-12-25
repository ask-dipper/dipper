// Tests for the app as the edits being saved leave it (concept/apps.md#hand-edits).
import type { App } from "@dipper/core/browser";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { useState } from "react";
import { previewOp } from "../layout/edit/preview.ts";
import { update, useAppAhead, type SendOp } from "./app-edit.ts";

const APP: App = {
  id: "sales",
  title: "Sales",
  layout: [{ id: "note", type: "markdown", text: "Hi", at: { x: 0, y: 0, w: 12, h: 8 } }],
};

/** An app whose saves the server accepts, or refuses, once the test calls `answer`. */
function setup(accepts: boolean) {
  const answers: (() => void)[] = [];
  const save = vi.fn<SendOp>();
  const { result } = renderHook(() => {
    const [saved, setSaved] = useState<App>(APP);
    save.mockImplementation(async (op) => {
      await new Promise<void>((resolve) => {
        answers.push(resolve);
      });
      if (accepts) {
        setSaved((from) => previewOp(from, op) ?? from);
      }
    });
    return useAppAhead(saved, save);
  });
  const answer = async (): Promise<void> =>
    act(async () => {
      for (const next of answers.splice(0)) {
        next();
      }
      return Promise.resolve();
    });
  return { result, save, answer };
}

it("draws two quick edits at once, the second on top of the first, and keeps them", async () => {
  const { result, save, answer } = setup(true);
  act(() => {
    void result.current.edit(update("note", { title: "Read me" }));
  });
  act(() => {
    void result.current.edit(update("note", { text: "Hello" }));
  });
  expect(result.current.app.layout).toMatchObject([{ title: "Read me", text: "Hello" }]);
  expect(save).toHaveBeenCalledTimes(2);
  await answer();
  expect(result.current.app.layout).toMatchObject([{ title: "Read me", text: "Hello" }]);
});

it("puts a deleted card back when the server refuses", async () => {
  const { result, answer } = setup(false);
  act(() => {
    void result.current.edit({ op: "component.remove", id: "note" });
  });
  expect(result.current.app.layout).toEqual([]);
  await answer();
  expect(result.current.app).toBe(APP);
});

it("sends nothing for an edit that changes nothing", () => {
  const { result, save } = setup(true);
  act(() => {
    void result.current.edit(update("note", { text: "Hi" }));
  });
  expect(save).not.toHaveBeenCalled();
});
