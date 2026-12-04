// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCENT_KEY, ACCENTS, setAccent, startAccent, useAccent } from "./accent.ts";

let stop: (() => void) | undefined;

const shown = (): string | null => document.documentElement.getAttribute("data-accent");

function start(onChange?: () => void): void {
  stop = startAccent(onChange);
}

afterEach(() => {
  stop?.();
  stop = undefined;
  // The module keeps the accent between tests, and a test counts changes from coral.
  setAccent("coral");
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-accent");
});

function Picker() {
  const [accent, pick] = useAccent();
  return (
    <div>
      <p>accent: {accent}</p>
      {ACCENTS.map((choice) => (
        <button
          key={choice}
          type="button"
          onClick={() => {
            pick(choice);
          }}
        >
          {choice}
        </button>
      ))}
    </div>
  );
}

describe("the accent", () => {
  it("is coral, the stylesheet's own, until the person picks one", () => {
    start();
    render(<Picker />);
    expect(shown()).toBeNull();
    expect(screen.getByText("accent: coral")).toBeTruthy();
  });

  it("shows the stored choice", () => {
    window.localStorage.setItem(ACCENT_KEY, "ocean");
    start();
    render(<Picker />);
    expect(shown()).toBe("ocean");
    expect(screen.getByText("accent: ocean")).toBeTruthy();
  });

  it("shows a pick, keeps it, and tells the listener", () => {
    const onChange = vi.fn();
    start(onChange);
    render(<Picker />);
    fireEvent.click(screen.getByRole("button", { name: "grape" }));
    expect(shown()).toBe("grape");
    expect(window.localStorage.getItem(ACCENT_KEY)).toBe("grape");
    expect(screen.getByText("accent: grape")).toBeTruthy();
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "coral" }));
    expect(shown()).toBeNull();
    expect(window.localStorage.getItem(ACCENT_KEY)).toBe("coral");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("follows a pick made in another tab", () => {
    start();
    render(<Picker />);
    window.localStorage.setItem(ACCENT_KEY, "tangerine");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: ACCENT_KEY }));
    });
    expect(shown()).toBe("tangerine");
    expect(screen.getByText("accent: tangerine")).toBeTruthy();
  });

  it("stops following when stopped", () => {
    start();
    stop?.();
    window.localStorage.setItem(ACCENT_KEY, "ocean");
    window.dispatchEvent(new StorageEvent("storage", { key: ACCENT_KEY }));
    expect(shown()).toBeNull();
  });
});

/** The script in index.html, which sets the accent before this module loads. */
function firstPaintScript(): string {
  const html = readFileSync(join(import.meta.dirname, "../../../index.html"), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (script === undefined) {
    throw new Error("index.html has no inline script.");
  }
  return script;
}

/** The accent the script shows, with `getItem` as the browser's storage. */
function firstPaintAccent(getItem: (key: string) => string | null): string | null {
  const attributes = new Map<string, string>();
  runInNewContext(firstPaintScript(), {
    localStorage: { getItem },
    matchMedia: () => ({ matches: false }),
    document: {
      documentElement: {
        classList: new Set<string>(),
        setAttribute: (name: string, value: string) => attributes.set(name, value),
      },
    },
  });
  return attributes.get("data-accent") ?? null;
}

describe("the first paint", () => {
  it.each([...ACCENTS, null, "mauve", "constructor"])("matches the app with %s stored", (value) => {
    if (value !== null) {
      window.localStorage.setItem(ACCENT_KEY, value);
    }
    start();
    const getItem = (key: string): string | null => (key === ACCENT_KEY ? value : null);
    expect(firstPaintAccent(getItem)).toBe(shown());
  });

  it("shows coral when the browser blocks storage", () => {
    const blocked = (): never => {
      throw new Error("Storage is blocked.");
    };
    expect(firstPaintAccent(blocked)).toBeNull();
  });
});
