import { fireEvent, renderHook } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { useGlobalKeys } from "./keys.ts";

it.each([
  ["search", { key: "k", ctrlKey: true }],
  ["the chat", { key: "j", ctrlKey: true }],
  ["a new conversation", { key: "J", ctrlKey: true, shiftKey: true }],
  ["the shortcuts", { key: "?", shiftKey: true }],
])("opens %s once while its keys are held down", (_, keys) => {
  const run = vi.fn();
  renderHook(() => {
    useGlobalKeys({ onSearch: run, onHelp: run, onChat: run, onNewChat: run });
  });
  // False once the page took the key for itself, which a held one must be too.
  expect(fireEvent.keyDown(window, keys)).toBe(false);
  expect(fireEvent.keyDown(window, { ...keys, repeat: true })).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});
