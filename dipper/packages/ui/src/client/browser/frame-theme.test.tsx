import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { useFrameTheme } from "./frame-theme.ts";

it("uses the latest chart colors when the mode and accent change and stops on unmount", async () => {
  const frame = document.createElement("iframe");
  const postMessage = vi.fn();
  Object.defineProperty(frame, "contentWindow", { value: { postMessage } });
  const { rerender, unmount } = renderHook((chart) => useFrameTheme(() => frame, chart), {
    initialProps: { "--chart-1": "#123456" },
  });
  const vars = { "--chart-1": "#654321" };
  rerender(vars);
  postMessage.mockClear();
  const html = document.documentElement;
  try {
    html.classList.add("dark");
    await Promise.resolve();
    html.setAttribute("data-accent", "forest");
    await Promise.resolve();
    unmount();
  } finally {
    html.classList.remove("dark");
    html.removeAttribute("data-accent");
  }
  await Promise.resolve();
  expect(postMessage.mock.calls).toEqual([
    [{ type: "dipper:theme", dark: true, accent: null, vars }, "*"],
    [{ type: "dipper:theme", dark: true, accent: "forest", vars }, "*"],
  ]);
});
