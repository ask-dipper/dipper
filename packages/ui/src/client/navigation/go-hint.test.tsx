import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import type { ReactNode } from "react";
import { Choice } from "../inputs/fields.tsx";
import { useGoHint } from "./go-hint.tsx";
import { GO_MS } from "./go-keys.ts";
import { useGlobalKeys } from "./keys.ts";

const nothing = (): void => undefined;

/** The keys and the hint, as the shell wires them. */
function Keys({
  data,
  chat = false,
  layers = false,
  admin = false,
  onGo = nothing,
}: {
  readonly data: boolean;
  readonly chat?: boolean;
  readonly layers?: boolean;
  readonly admin?: boolean;
  readonly onGo?: () => void;
}): ReactNode {
  const [hint, onWaiting] = useGoHint({ data, chat, layers, admin });
  useGlobalKeys({ onSearch: nothing, onHelp: nothing, onGo, onWaiting });
  return hint;
}

const press = (...keys: string[]) => {
  for (const key of keys) {
    fireEvent.keyDown(document.body, { key });
  }
};
const hint = () => screen.queryByRole("status");
const offered = () => screen.queryAllByRole("listitem").map((item) => item.textContent);

afterEach(() => {
  vi.useRealTimers();
});

test("G shows the G key, an empty key, and each letter that counts next", () => {
  render(<Keys data />);
  expect(hint()).toBeNull();
  press("g");
  expect(screen.getByLabelText("G pressed")).toBeTruthy();
  expect(offered()).toEqual([
    "HHome",
    "AApps",
    "MMetrics",
    "DData",
    "SSettings",
    "LAlerts",
    "BLast app",
    "↑Top",
    "↓Bottom",
  ]);
  press("a");
  expect(hint()).toBeNull();
});

test("G then D shows both keys and offers Data health", () => {
  render(<Keys data />);
  press("g", "d");
  expect(screen.getByLabelText("G then D pressed")).toBeTruthy();
  expect(offered()).toEqual(["HData health", "CCubes"]);
  press("h");
  expect(hint()).toBeNull();
});

test("without the Data page, D isn't offered, though G then D still waits for H", () => {
  render(<Keys data={false} />);
  press("g");
  expect(offered()).toEqual([
    "HHome",
    "AApps",
    "MMetrics",
    "SSettings",
    "LAlerts",
    "BLast app",
    "↑Top",
    "↓Bottom",
  ]);
  press("d");
  expect(offered()).toEqual(["HData health"]);
});

test("the hint goes once the moment for the next letter passes, or on any other key", () => {
  vi.useFakeTimers();
  render(<Keys data />);
  press("g");
  act(() => {
    vi.advanceTimersByTime(GO_MS - 1);
  });
  expect(offered()).not.toEqual([]);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(hint()).toBeNull();
  press("g", "x");
  expect(hint()).toBeNull();
});

test("clears a pending hint when the shortcut callbacks change", () => {
  const { rerender } = render(<Keys data />);
  press("g");
  expect(hint()).not.toBeNull();
  const next = vi.fn();
  rerender(<Keys data onGo={next} />);
  expect(hint()).toBeNull();
  press("a");
  expect(next).not.toHaveBeenCalled();
});

test("typing higher into a choice selects it without going Home", async () => {
  const onGo = vi.fn();
  const change = vi.fn();
  render(
    <>
      <Keys data onGo={onGo} />
      <Choice
        label="Better result"
        value="lower"
        options={[
          { value: "lower", label: "Lower is better" },
          { value: "higher", label: "Higher is better" },
        ]}
        onChange={change}
      />
    </>,
  );
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
  const list = screen.getByRole("listbox");
  for (const key of "higher") {
    fireEvent.keyDown(list, { key });
  }
  expect(onGo).not.toHaveBeenCalled();
  const option = screen.getByRole("option", { name: "Higher is better" });
  await eventually(() => {
    expect(document.activeElement).toBe(option);
  });
  fireEvent.keyDown(option, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("higher");
});

test("G typed into a field shows nothing", () => {
  render(<Keys data />);
  const field = document.createElement("input");
  document.body.append(field);
  fireEvent.keyDown(field, { key: "g" });
  field.remove();
  expect(hint()).toBeNull();
});

test("with the chat, G offers J and R, and G then J offers N, E, and C", () => {
  render(<Keys data chat />);
  press("g");
  expect(offered()).toContain("JChat");
  expect(offered()).toContain("RLast chat");
  press("j");
  expect(screen.getByLabelText("G then J pressed")).toBeTruthy();
  expect(offered()).toEqual(["NNew chat", "EExpand chat", "CClose chat"]);
});

test("for a developer, G then D offers each layer of Data", () => {
  render(<Keys data layers />);
  press("g", "d");
  expect(offered()).toEqual(["HData health", "CCubes", "MModels", "SStaging", "RRaw tables"]);
});

test("G then S shows both keys, and offers an admin's sections only to an admin", () => {
  const { unmount } = render(<Keys data admin />);
  press("g", "s");
  expect(screen.getByLabelText("G then S pressed")).toBeTruthy();
  expect(offered()).toEqual(["PPeople", "AAppearance", "OGroups and scopes", "UUsage"]);
  unmount();
  render(<Keys data={false} />);
  press("g", "s");
  expect(offered()).toEqual(["AAppearance"]);
});
