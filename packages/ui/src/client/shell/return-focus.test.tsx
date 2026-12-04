// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useReturnFocus } from "./return-focus.ts";

it("takes over dialog focus restoration and returns focus to the original control", () => {
  const { result } = renderHook(useReturnFocus);
  const opener = document.body.appendChild(document.createElement("button"));
  const other = document.body.appendChild(document.createElement("button"));
  try {
    opener.focus();
    result.current.remember();
    other.focus();
    const closing = new Event("closeAutoFocus", { cancelable: true });
    result.current.giveBack(closing);
    expect(closing.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(opener);
  } finally {
    opener.remove();
    other.remove();
  }
});
