import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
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

test("the usual choices return after a temporary pause", () => {
  const calendar = {
    zone: SCHEDULE.timeZone,
    cron: SCHEDULE.cron,
    value: { pauseUntil: "2020-01-01T00:00:00Z" },
  };
  render(<HowOften label={LABEL} schedule={{ ...SCHEDULE, calendar }} change={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: new RegExp(LABEL, "u") }));
  expect(screen.getByRole("radio", { name: "Weekly" })).toBeDefined();
});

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

const FAST = {
  ...SCHEDULE,
  cadence: {
    setting: "sources.shopify_orders.schedule.refresh",
    allowed: ["every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"],
    current: "hourly",
  },
};

/** Opens a standard-library source's choices: Off, 5 minutes, 15 minutes, Hourly, Daily, Weekly. */
function openAdvised(schedule = FAST) {
  render(<HowOften label={LABEL} schedule={schedule} advise change={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${LABEL}`, "u") }));
}

test("stars the recommended cadence of a standard source and marks the faster ones", () => {
  openAdvised();
  expect(
    screen
      .getAllByRole("radio")
      .map((radio) => [radio.textContent, radio.getAttribute("aria-description")]),
  ).toEqual([
    ["Off", null],
    ["Every 5 minutes", "Runs can overlap"],
    ["Every 15 minutes", "Runs can overlap"],
    ["Hourly", "Recommended"],
    ["Daily", null],
    ["Weekly", null],
  ]);
  expect(screen.getByRole("note").textContent).toBe("Hourly is recommended.");
});

test("says runs can overlap under the list while a faster cadence is the one picked", () => {
  openAdvised();
  fireEvent.click(screen.getByRole("radio", { name: "Every 5 minutes" }));
  expect(screen.getByRole("note").textContent).toBe("At this speed, runs can overlap.");
  expect(screen.getByRole("button", { name: "Run every 5 minutes" })).toBeTruthy();
});

test("says the same of a schedule that already runs faster than recommended", () => {
  openAdvised({ ...FAST, cadence: { ...FAST.cadence, current: "every_15_minutes" } });
  expect(screen.getByRole("note").textContent).toBe("At this speed, runs can overlap.");
});

test("gives no advice on a load that isn't from the standard library", () => {
  render(<HowOften label={LABEL} schedule={FAST} change={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: `${LABEL}: Hourly` }));
  expect(screen.getByRole("radio", { name: "Hourly" }).getAttribute("aria-description")).toBeNull();
  expect(screen.queryByRole("note")).toBeNull();
});
