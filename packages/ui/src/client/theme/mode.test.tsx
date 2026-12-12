import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { MODE_KEY, MODES, showHostMode, startMode, useDark, useMode } from "./mode.ts";

const system = window.matchMedia("(prefers-color-scheme: dark)");
let systemDark = false;
let stop: (() => void) | undefined;

/** Changes the computer's setting, as the browser reports it. */
function setSystem(dark: boolean): void {
  systemDark = dark;
  system.dispatchEvent(new Event("change"));
}

const isDark = (): boolean => document.documentElement.classList.contains("dark");

function start(): void {
  stop = startMode();
}

beforeEach(() => {
  systemDark = false;
  spyOnGetter(system, "matches").mockImplementation(() => systemDark);
  vi.spyOn(window, "matchMedia").mockReturnValue(system);
});

afterEach(() => {
  stop?.();
  stop = undefined;
  // One test makes reading localStorage throw.
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
});

function Picker() {
  const [mode, setMode] = useMode();
  const dark = useDark();
  return (
    <div>
      <p>
        {mode}, {dark ? "showing dark" : "showing light"}
      </p>
      {MODES.map((choice) => (
        <button
          key={choice}
          type="button"
          onClick={() => {
            setMode(choice);
          }}
        >
          {choice}
        </button>
      ))}
    </div>
  );
}

describe("the mode", () => {
  it("follows the computer's setting until the person picks", () => {
    start();
    expect(isDark()).toBe(false);
    act(() => {
      setSystem(true);
    });
    expect(isDark()).toBe(true);
    act(() => {
      setSystem(false);
    });
    expect(isDark()).toBe(false);
  });

  it("shows the stored choice whatever the computer's setting", () => {
    window.localStorage.setItem(MODE_KEY, "dark");
    start();
    expect(isDark()).toBe(true);
    setSystem(true);
    setSystem(false);
    expect(isDark()).toBe(true);

    stop?.();
    systemDark = true;
    window.localStorage.setItem(MODE_KEY, "light");
    start();
    expect(isDark()).toBe(false);
  });

  it("keeps the person's choice for the next visit and redraws", () => {
    start();
    render(<Picker />);
    expect(screen.getByText("system, showing light")).toBeTruthy();

    act(() => {
      screen.getByText("dark").click();
    });
    expect(screen.getByText("dark, showing dark")).toBeTruthy();
    expect(isDark()).toBe(true);
    expect(window.localStorage.getItem(MODE_KEY)).toBe("dark");

    act(() => {
      screen.getByText("system").click();
    });
    expect(screen.getByText("system, showing light")).toBeTruthy();
    expect(isDark()).toBe(false);
    expect(window.localStorage.getItem(MODE_KEY)).toBe("system");

    act(() => {
      setSystem(true);
    });
    expect(screen.getByText("system, showing dark")).toBeTruthy();
  });

  it("redraws the tab icon when the effective mode changes", () => {
    const styles = document.createElement("style");
    styles.textContent = `:root { --theme-accent: light-token }
      :root.dark { --theme-accent: dark-token }`;
    document.head.append(styles);
    try {
      start();
      render(<Picker />);
      const icon = () => document.querySelector("link[rel='icon']")?.getAttribute("href");
      expect(icon()).toContain("light-token");
      fireEvent.click(screen.getByText("dark"));
      expect(icon()).toContain("dark-token");
      fireEvent.click(screen.getByText("system"));
      expect(icon()).toContain("light-token");
      act(() => {
        setSystem(true);
      });
      expect(icon()).toContain("dark-token");
    } finally {
      styles.remove();
      document.querySelector("link[rel='icon']")?.remove();
    }
  });

  it("follows a choice made in another tab", () => {
    start();
    render(<Picker />);
    window.localStorage.setItem(MODE_KEY, "dark");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: MODE_KEY }));
    });
    expect(screen.getByText("dark, showing dark")).toBeTruthy();
  });

  it("shows a chat app's mode in a view, or the computer's until the app says", () => {
    render(<Picker />);
    systemDark = true;
    act(() => {
      showHostMode(undefined);
    });
    expect(screen.getByText(/showing dark/)).toBeTruthy();
    act(() => {
      showHostMode("light");
    });
    expect(screen.getByText(/showing light/)).toBeTruthy();
    expect(isDark()).toBe(false);
    act(() => {
      showHostMode("dark");
    });
    expect(isDark()).toBe(true);
    expect(window.localStorage.getItem(MODE_KEY)).toBeNull();
  });
});

/** The script in index.html, which sets the mode before this module loads. */
function firstPaintScript(): string {
  const html = readFileSync(join(import.meta.dirname, "../../../index.html"), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (script === undefined) {
    throw new Error("index.html has no inline script.");
  }
  return script;
}

/** Whether the script shows dark mode, with `getItem` as the browser's storage. */
function firstPaintIsDark(getItem: (key: string) => string | null, computerDark: boolean): boolean {
  const classes = new Set<string>();
  runInNewContext(firstPaintScript(), {
    localStorage: { getItem },
    matchMedia: () => ({ matches: computerDark }),
    document: { documentElement: { classList: classes } },
  });
  return classes.has("dark");
}

describe("the first paint", () => {
  it.each([
    { value: null, computerDark: true },
    { value: "light", computerDark: true },
    { value: "dark", computerDark: false },
    { value: "sepia", computerDark: true },
  ])(
    "matches the app with $value stored and a dark computer: $computerDark",
    ({ value, computerDark }) => {
      if (value !== null) {
        window.localStorage.setItem(MODE_KEY, value);
      }
      systemDark = computerDark;
      start();
      const getItem = (key: string): string | null => (key === MODE_KEY ? value : null);
      expect(firstPaintIsDark(getItem, computerDark)).toBe(isDark());
    },
  );

  it("follows the computer's setting when the browser blocks storage", () => {
    const blocked = (): never => {
      throw new Error("Storage is blocked.");
    };
    expect(firstPaintIsDark(blocked, true)).toBe(true);
    expect(firstPaintIsDark(blocked, false)).toBe(false);
  });
});
