// @vitest-environment happy-dom
// A cut-off cell's full value on the Data page (concept/interface.md#data-page): on hover, or on a
// tap on a touch screen, only when the text doesn't fit, wrapped, JSON indented, with a copy button.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CellPeek, fullValueOf } from "./cell-peek.tsx";
import { Rows } from "./rows-view.tsx";
import { overflowPast36, touchScreen } from "../../../../test/client/overflow.ts";

beforeEach(overflowPast36);

afterEach(() => {
  vi.restoreAllMocks();
});

const LONG = "a".repeat(60);
const FITS = "b".repeat(30);

/** A cell in a row of a table, as the Data page draws it. */
function cell(text: string, cutAt?: number) {
  render(
    <table>
      <tbody>
        <tr>
          <td>
            <CellPeek text={text} touch={false} cutAt={cutAt} />
          </td>
        </tr>
      </tbody>
    </table>,
  );
  return screen.getByText(text);
}

const hover = (element: HTMLElement) => {
  fireEvent.pointerEnter(element, { pointerType: "mouse" });
};

describe("a cut-off cell", () => {
  it("shows its full value on hover", async () => {
    hover(cell(LONG));
    const card = await screen.findByRole("dialog");
    expect(card.textContent).toContain(LONG);
  });

  it("shows nothing for text that fits, however long", async () => {
    hover(cell(FITS));
    await new Promise((done) => {
      setTimeout(done, 400);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on a tap on a touch screen, and not for text that fits", async () => {
    touchScreen();
    const value = { columns: { NOTE: "TEXT", CODE: "TEXT" }, rows: [{ NOTE: LONG, CODE: FITS }] };
    render(<Rows rows={{ state: "loaded", value }} />);
    fireEvent.click(screen.getByText(FITS));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText(LONG));
    expect((await screen.findByRole("dialog")).textContent).toContain(LONG);
  });

  it("says when the value was cut before it reached the page", async () => {
    const cut = `${`[${"1,".repeat(2000)}`.slice(0, 4000)}…`;
    hover(cell(cut, 4000));
    const card = await screen.findByRole("dialog");
    expect(card.textContent).toContain("Cut at 4,000 characters.");
    expect(document.querySelector("[data-full-value] pre")?.textContent).toBe(cut);
  });
});

describe("a cell's full value", () => {
  it("indents a JSON list or object", () => {
    expect(fullValueOf('["wholesale","vip","repeat-buyer","holiday-2026"]')).toEqual({
      text: '[\n  "wholesale",\n  "vip",\n  "repeat-buyer",\n  "holiday-2026"\n]',
      json: true,
    });
    expect(fullValueOf('{"name":"gift_message","value":"Happy birthday"}').text).toBe(
      '{\n  "name": "gift_message",\n  "value": "Happy birthday"\n}',
    );
  });

  it("keeps JSON as written when reading it again would change it", () => {
    for (const text of ['[{"price":125.80}]', '{"id":12345678901234567890}', '[ "spaced" ]']) {
      expect(fullValueOf(text)).toEqual({ text, json: false });
    }
  });

  it("keeps other text as it is", () => {
    expect(fullValueOf("Leave at the back door")).toEqual({
      text: "Leave at the back door",
      json: false,
    });
    expect(fullValueOf("[not json")).toEqual({ text: "[not json", json: false });
  });

  it("shows indented JSON in a monospace font", async () => {
    const tags = `["wholesale","vip","repeat-buyer","holiday-2026","gift"]`;
    hover(cell(tags));
    await screen.findByRole("dialog");
    const shown = document.querySelector("[data-full-value] pre");
    expect(shown?.textContent).toBe(fullValueOf(tags).text);
    expect(shown?.className).toContain("font-mono");
  });
});

describe("the copy button", () => {
  it("copies the text as the cell holds it, and says so", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const tags = `["wholesale","vip","repeat-buyer","holiday-2026","gift"]`;
    hover(cell(tags));
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(tags);
  });

  it("says when there is no clipboard, and forgets it once the card closes", async () => {
    const real = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    try {
      const shown = cell(LONG);
      hover(shown);
      fireEvent.click(await screen.findByRole("button", { name: "Copy" }));
      expect(
        await screen.findByText("Couldn’t copy. Select the text and copy it manually."),
      ).toBeTruthy();
      act(() => {
        fireEvent.keyDown(document.body, { key: "Escape" });
      });
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      hover(shown);
      await screen.findByRole("dialog");
      expect(screen.queryByText(/Couldn’t copy/u)).toBeNull();
    } finally {
      if (real === undefined) {
        Reflect.deleteProperty(navigator, "clipboard");
      } else {
        Object.defineProperty(navigator, "clipboard", real);
      }
    }
  });
});

describe("a wide table", () => {
  const table = (rows: number, columns: number) => ({
    columns: Object.fromEntries(
      Array.from({ length: columns }, (_, index) => [`C${String(index)}`, "TEXT"]),
    ),
    rows: Array.from({ length: rows }, (_, row) =>
      Object.fromEntries(
        Array.from({ length: columns }, (__, index) => [
          `C${String(index)}`,
          `${String(row)}-${String(index)}-`.padEnd(30, "x"),
        ]),
      ),
    ),
  });

  const touchChecks = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(([query]) => query === "(hover: none)").length;

  it("mounts no card for values that fit, and checks for touch once", () => {
    const asks = vi.spyOn(window, "matchMedia");
    const small = render(<Rows rows={{ state: "loaded", value: table(1, 1) }} />);
    const once = touchChecks(asks);
    small.unmount();
    asks.mockClear();
    render(<Rows rows={{ state: "loaded", value: table(50, 100) }} />);
    expect(document.querySelector('[data-slot^="popover"]')).toBeNull();
    expect(touchChecks(asks)).toBe(once);
  });
});
