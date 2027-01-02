import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { MAYA, sampleApi } from "../../../../stories/sample.ts";
import type { Session } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { ProfileSection } from "./profile.tsx";

it("shows a role changed after the person saved their name", async () => {
  let session: Session = { ...MAYA, signedIn: true, picked: false };
  const api = sampleApi({
    session: async () => Promise.resolve(session),
    updateName: async (name) => {
      session = { ...session, name };
      return Promise.resolve();
    },
    fluency: async () => Promise.resolve("data" as const),
  });
  render(<ProfileSection api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Maya C" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Maya C")).toBeDefined();
  expect(screen.getByText("Editor")).toBeDefined();

  session = { ...session, role: "developer" };
  act(reportWrote);
  expect(await screen.findByText("Developer")).toBeDefined();
});
