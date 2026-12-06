// @vitest-environment happy-dom
// G then L goes to Alerts, G then D then a letter to a layer of Data, and G then S then a letter to
// a section of Settings, for those who may open it.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type { Session } from "../api.ts";
import { NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { Route } from "../navigation/router.tsx";
import { Shell } from "./shell.tsx";

const SAM: Session = {
  current: "sam@acme.com",
  people: [],
  signedIn: true,
  picked: false,
  methods: [],
  admin: false,
  role: "viewer",
  groups: ["everyone"],
  admins: [],
};
const ADMIN: Session = { ...SAM, admin: true };
const DEVELOPER: Session = { ...SAM, role: "developer" };
const ADMIN_DEV: Session = { ...SAM, admin: true, role: "developer" };

const PATHS = [
  "/",
  "/apps",
  "/alerts",
  "/metrics",
  "/data",
  "/data/models",
  "/data/staging",
  "/data/raw",
  "/settings",
  "/settings/people",
  "/settings/appearance",
  "/settings/groups",
  "/settings/usage",
];
// Each page says its own address.
const ROUTES: readonly Route[] = PATHS.map((path) => ({ path, page: () => <main>{path}</main> }));

function show(path: string, session: Session) {
  window.history.replaceState(null, "", path);
  return render(<Shell session={session} api={fakeApi({})} routes={ROUTES} chat={NO_CHAT} />);
}

const press = (...keys: string[]) => {
  for (const key of ["g", ...keys]) {
    fireEvent.keyDown(document.body, { key });
  }
};
/** The page on screen and the address, which match where a key went. */
const where = () => `${screen.getByRole("main").textContent} at ${window.location.pathname}`;
const on = (path: string) => `${path} at ${path}`;
const back = async (path: string) => {
  act(() => {
    window.history.back();
  });
  await waitFor(() => {
    expect(where()).toBe(on(path));
  });
};

test("a developer's G then D then M, S, or R goes to Models, Staging, or Raw tables, in place of Data", async () => {
  show("/apps", DEVELOPER);
  press("d", "m");
  expect(where()).toBe(on("/data/models"));
  await back("/apps");
  press("d", "s");
  expect(where()).toBe(on("/data/staging"));
  press("d", "r");
  expect(where()).toBe(on("/data/raw"));
});

test("G then D then M from Data goes back to Data", async () => {
  show("/data", DEVELOPER);
  press("d", "m");
  expect(where()).toBe(on("/data/models"));
  await back("/data");
});

test("an admin's G then D then C goes to Cubes in place of Data, and M goes nowhere", async () => {
  show("/apps", ADMIN);
  press("d", "c");
  expect(where()).toBe(on("/data"));
  await back("/apps");
  press("d", "m");
  expect(where()).toBe(on("/data"));
});

test("G then L goes to Alerts for anyone", () => {
  show("/", SAM);
  press("l");
  expect(where()).toBe(on("/alerts"));
});

test("an admin's G then S then P, A, O, or U goes to that section, in place of Settings", async () => {
  show("/apps", ADMIN);
  press("s", "p");
  expect(where()).toBe(on("/settings/people"));
  await back("/apps");
  press("s", "a");
  expect(where()).toBe(on("/settings/appearance"));
  press("s", "o");
  expect(where()).toBe(on("/settings/groups"));
  press("s", "u");
  expect(where()).toBe(on("/settings/usage"));
});

test("G then S then U from Settings goes back to Settings", async () => {
  show("/settings", ADMIN);
  press("s", "u");
  expect(where()).toBe(on("/settings/usage"));
  await back("/settings");
});

test("without admin, G then S then P stays on Settings", () => {
  show("/", DEVELOPER);
  press("s", "p");
  expect(where()).toBe(on("/settings"));
});

test("a viewer's G then S then A goes to Appearance", () => {
  show("/", SAM);
  press("s", "a");
  expect(where()).toBe(on("/settings/appearance"));
});

test("G right after G then S starts again", () => {
  show("/", ADMIN);
  press("s");
  press("m");
  expect(where()).toBe(on("/metrics"));
});

/** The new rows in the shortcuts list, each with its keys, in the list's order. */
const NEW_ROWS = [
  "Go to Cubes in DataGDC",
  "Go to Models in DataGDM",
  "Go to Staging in DataGDS",
  "Go to Raw tables in DataGDR",
  "Go to People in SettingsGSP",
  "Go to Appearance in SettingsGSA",
  "Go to Groups and scopes in SettingsGSO",
  "Go to Usage in SettingsGSU",
  "Go to AlertsGL",
];

async function newRows(session: Session): Promise<string[]> {
  show("/", session);
  fireEvent.keyDown(document.body, { key: "?", shiftKey: true });
  const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  const rows = within(list)
    .getAllByRole("term")
    .map((term) => term.closest("div")?.textContent ?? "");
  return rows.filter((row) => NEW_ROWS.includes(row));
}

test("the shortcuts list names each new key the person can use", async () => {
  expect(await newRows(ADMIN_DEV)).toEqual(NEW_ROWS);
});

test("the shortcuts list leaves out the layers for an admin, and admin sections for a viewer", async () => {
  const [cubes, , , , ...settingsAndAlerts] = NEW_ROWS;
  expect(await newRows(ADMIN)).toEqual([cubes, ...settingsAndAlerts]);
});

test("a viewer's shortcuts list has only Alerts and Appearance of the new keys", async () => {
  expect(await newRows(SAM)).toEqual(["Go to Appearance in SettingsGSA", "Go to AlertsGL"]);
});
