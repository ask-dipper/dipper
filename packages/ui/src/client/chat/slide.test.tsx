// The chat panel slides in from the right and back out (slide.tsx), in the shell.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

const toggle = (): void => {
  fireEvent.keyDown(window, { key: "j", metaKey: true });
};

/** The panel, whether or not a reader can reach it. */
const panel = (): HTMLElement | null => document.querySelector('aside[aria-label="Ask Dipper"]');

/** The strip of the page the panel slides in. */
function strip(): HTMLElement {
  const parent = panel()?.parentElement;
  if (parent === null || parent === undefined) {
    throw new Error("The panel isn't on the page.");
  }
  return parent;
}

async function shown(): Promise<void> {
  show(fakeChat());
  await screen.findByRole("button", { name: "Ask" });
}

describe("the chat panel's slide", () => {
  it("opens from no width, clipped so the panel never hangs off the page", async () => {
    await shown();
    toggle();
    expect(strip().style.width).toBe("0px");
    expect(strip().className).toContain("overflow-x-clip");
    // Once it is open, nothing clips the resize handle, which sits across the panel's edge.
    await waitFor(() => {
      expect(strip().className).not.toContain("overflow-x-clip");
    });
    expect(strip().style.width).not.toBe("0px");
  });

  it("stays while it slides shut, out of reach, and then goes", async () => {
    await shown();
    toggle();
    await waitFor(() => {
      expect(strip().className).not.toContain("overflow-x-clip");
    });
    toggle();
    expect(panel()).not.toBeNull();
    expect(strip().inert).toBe(true);
    expect(strip().className).toContain("overflow-x-clip");
    expect(screen.queryByRole("complementary", { name: "Ask Dipper" })).toBeNull();
    await waitFor(() => {
      expect(panel()).toBeNull();
    });
  });

  it("opens again from where it was when asked for while it shuts", async () => {
    await shown();
    toggle();
    await waitFor(() => {
      expect(strip().className).not.toContain("overflow-x-clip");
    });
    const first = panel();
    toggle();
    toggle();
    expect(panel()).toBe(first);
    expect(strip().inert).toBe(false);
    expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBe<HTMLElement | null>(
      first,
    );
    await waitFor(() => {
      expect(strip().className).not.toContain("overflow-x-clip");
    });
  });
});
