import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { spyOnGetter } from "../../../../../../scripts/test/stubs.ts";
import { Updated } from "./updated.tsx";

let visibility: DocumentVisibilityState = "visible";
const show = (state: DocumentVisibilityState) => {
  visibility = state;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};
const pass = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  spyOnGetter(document, "visibilityState").mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("keeps no clock running before the loads are read", () => {
  render(<Updated at={undefined} />);
  expect(vi.getTimerCount()).toBe(0);
});

test("counts up while the tab shows, holds still while it's hidden, and catches up on return", () => {
  render(<Updated at={Date.now()} />);
  pass(20_000);
  expect(screen.getByText("Updated 20 sec ago")).toBeDefined();
  show("hidden");
  pass(20_000);
  expect(screen.getByText("Updated 20 sec ago")).toBeDefined();
  show("visible");
  expect(screen.getByText("Updated 40 sec ago")).toBeDefined();
});
