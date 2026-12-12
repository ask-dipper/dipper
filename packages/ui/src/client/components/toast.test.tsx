// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOAST_MS, useToast } from "./toast.tsx";

function Page({ ms }: { readonly ms?: number }) {
  const [toast, show] = useToast();
  return (
    <>
      <button
        onClick={() => {
          show("Published.", ms === undefined ? { success: true } : { ms });
        }}
      >
        Show
      </button>
      {toast}
    </>
  );
}

const show = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "Show" }));
};

const pass = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe("useToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the line, then takes it away", () => {
    render(<Page />);
    show();
    expect(screen.getByRole("status").textContent).toBe("Published.");
    expect(screen.getByRole("status").querySelector("svg")).not.toBeNull();
    pass(TOAST_MS - 1);
    expect(screen.getByRole("status").textContent).toBe("Published.");
    pass(1);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("starts the time again when the same line shows twice", () => {
    render(<Page />);
    show();
    pass(TOAST_MS - 1000);
    show();
    pass(TOAST_MS - 1000);
    expect(screen.getByRole("status").textContent).toBe("Published.");
    pass(1000);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("keeps a line for as long as it is told, and fades it over that time", () => {
    render(<Page ms={8000} />);
    show();
    expect(screen.getByText("Published.").style.animationDuration).toBe("8000ms");
    expect(screen.getByRole("status").querySelector("svg")).toBeNull();
    pass(TOAST_MS);
    expect(screen.getByRole("status").textContent).toBe("Published.");
    pass(8000 - TOAST_MS);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
