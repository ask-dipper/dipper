// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { HowOften } from "./how-often.tsx";

const SCHEDULE = {
  name: "klaviyo_refresh_schedule",
  title: "Keep up to date",
  when: "Daily at 6:12 AM",
  cron: "12 6 * * *",
  timeZone: "America/New_York",
  on: true,
  cadence: {
    setting: "sources.klaviyo.schedule.refresh",
    allowed: ["daily", "weekly"],
    current: "daily",
  },
};
const LABEL = "How often Klaviyo runs";

afterEach(cleanup);

/** Opens the choices and returns them in order: Off, Daily, Weekly. */
function open(change = vi.fn(async () => Promise.resolve())) {
  render(<HowOften label={LABEL} schedule={SCHEDULE} change={change} />);
  fireEvent.click(screen.getByRole("button", { name: `${LABEL}: Daily` }));
  return { change, radios: screen.getAllByRole("radio") };
}

const press = (key: string): void => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
};

const focused = (): string | null => document.activeElement?.textContent ?? null;

test("makes the choices one tab stop, at the one the schedule stands at", () => {
  const { radios } = open();
  expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1]);
});

test("moves between the choices with the arrow keys, Home, and End, without picking one", () => {
  const { change, radios } = open();
  radios[1]?.focus();
  press("ArrowDown");
  expect(focused()).toBe("Weekly");
  press("ArrowDown");
  expect(focused()).toBe("Off");
  press("ArrowUp");
  expect(focused()).toBe("Weekly");
  press("ArrowLeft");
  expect(focused()).toBe("Daily");
  press("ArrowRight");
  expect(focused()).toBe("Weekly");
  press("Home");
  expect(focused()).toBe("Off");
  press("End");
  expect(focused()).toBe("Weekly");
  expect(change).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Run weekly" })).toBeNull();
});
