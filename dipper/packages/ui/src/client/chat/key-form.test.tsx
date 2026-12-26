// An outside API's key form in the chat: what it shows before the key is entered, what it saves, and
// what the agent hears of it. Never the key.
import type { ConnectionKeyForm } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { failing } from "../../../test/client/fake-api.ts";
import type { NewConnection } from "../ai-api.ts";
import { ConnectionFormCard } from "./key-form.tsx";
import { rowsOf } from "./rows.ts";
import { EMPTY_VIEW } from "./state.ts";

const KEY = "sq_made_up_0000";
const FORM: ConnectionKeyForm = {
  id: "squarespace",
  title: "Squarespace",
  url: "https://api.squarespace.example/v2",
  header: "Authorization: Bearer {key}",
  headers: { "Api-Version": "7" },
  reads: [],
  changes: false,
  help: "Open Settings > Developer API Keys and make a key that only reads.",
  try: { path: "/commerce/products" },
  key: { set: false },
};

type Api = Parameters<typeof ConnectionFormCard>[0]["api"];

function open(form: ConnectionKeyForm, tryConnection: Api["tryConnection"]) {
  const saved: NewConnection[] = [];
  const said: string[] = [];
  const saveConnection = async (connection: NewConnection): Promise<void> => {
    saved.push(connection);
    return Promise.resolve();
  };
  const card = render(
    <ConnectionFormCard
      form={form}
      api={{ saveConnection, tryConnection }}
      onSay={(text) => said.push(text)}
    />,
  );
  return { saved, said, card };
}

const answering = (status: number) => async () =>
  Promise.resolve({ status, headers: {}, text: "private words" });

function enter(): void {
  const field = screen.getByLabelText("Key");
  fireEvent.change(field, { target: { value: ` ${KEY} ` } });
  fireEvent.submit(field);
}

it("shows where the key goes, saves it, tries it, and tells the agent", async () => {
  const { saved, said, card } = open(FORM, answering(200));
  expect(screen.getByText("https://api.squarespace.example/v2")).toBeTruthy();
  expect(screen.getByText("Api-Version: 7")).toBeTruthy();
  expect(screen.getByText("Only read. It refuses any change")).toBeTruthy();
  expect(screen.getByText(/goes only to api\.squarespace\.example\./u)).toBeTruthy();
  enter();
  expect(await screen.findByText("It works. Squarespace answered.")).toBeTruthy();
  const { id: connection, title, url, header, headers, reads, changes } = FORM;
  expect(saved).toEqual([
    { connection, title, url, header, headers, reads, changes, key: KEY, replace: false },
  ]);
  expect(said).toEqual(["I saved the key for Squarespace. The first read worked."]);
  expect(card.container.innerHTML).not.toContain(KEY);
});

it("has the agent look into a refusal, and never passes on what the tool wrote", async () => {
  const { saved, said } = open({ ...FORM, replaces: "https://api.old.example" }, answering(403));
  expect(screen.getByText("https://api.old.example")).toBeTruthy();
  enter();
  expect(await screen.findByText(/answered the first read with 403/u)).toBeTruthy();
  expect(saved).toMatchObject([{ replace: true }]);
  expect(said).toEqual([
    "I saved the key for Squarespace. The first read, /commerce/products, answered 403. Find out why.",
  ]);
});

it("keeps the key it saved when the tool never answers", async () => {
  const { said } = open(FORM, failing("Squarespace didn't answer."));
  enter();
  expect(await screen.findByText(/The first read failed\./u)).toBeTruthy();
  expect(said).toEqual([
    "I saved the key for Squarespace. The first read failed: Squarespace didn't answer.",
  ]);
});

it("keeps only the newest form for a connection", () => {
  const corrected = { ...FORM, url: "https://api.squarespace.example/v3" };
  const other = { ...FORM, id: "shiphero" };
  const history = [FORM, other, corrected].map((connectionForm, index) => ({
    type: "tool_result" as const,
    callId: `call-${String(index)}`,
    ok: true,
    connectionForm,
  }));
  const shown = rowsOf({ ...EMPTY_VIEW, history }).flatMap((row) =>
    row.kind === "connectionForm" ? [row.form] : [],
  );
  expect(shown).toEqual([other, corrected]);
});
