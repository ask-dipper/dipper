import type { UsageStatus } from "@dipper/core/browser";
import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { MAYA, sampleSession } from "../../../../stories/sample.ts";
import { failing, fakeApi } from "../../../../test/client/fake-api.ts";
import type { Session } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { HelpPage } from "./help.tsx";

const STATUS: UsageStatus = {
  month: "2026-12",
  spentUsd: 62.5,
  fairUseUsd: null,
  ceilingUsd: 100,
  percentOfCeiling: 62.5,
  overageUsd: 0,
  perPersonUsd: 20,
  yourLimitUsd: 20,
  host: null,
  canRaiseWorkspace: true,
  people: [
    {
      person: "maya@acme.com",
      costUsd: 5,
      runs: 3,
      limitUsd: 20,
      ownLimit: false,
      listed: true,
    },
  ],
};

function show(session: Session, usageStatus: () => Promise<UsageStatus>) {
  render(
    <PageChatProvider value={DESK_CHAT}>
      <HelpPage session={session} api={fakeApi({ usageStatus })} />
    </PageChatProvider>,
  );
}

it("shows an admin their own AI use, not everyone's, and when a reached limit ends", async () => {
  show(MAYA, async () => Promise.resolve(STATUS));
  expect(await screen.findByText("$5.00")).toBeDefined();
  expect(screen.queryByText("$62.50")).toBeNull();
  expect(screen.getByRole("meter").getAttribute("aria-valuenow")).toBe("25");
  expect(screen.getByText(/routines stop until January 1/)).toBeDefined();
});

it("names who can change a viewer's role, and leaves AI use out where nothing counts it", async () => {
  show(
    { ...sampleSession(), admins: ["maya@acme.com"] },
    failing("This workspace has no database.", "not_set_up"),
  );
  expect(await screen.findByText(/your role or your AI limit: maya@acme.com/)).toBeDefined();
  expect(screen.queryByRole("region", { name: "Your AI use this month" })).toBeNull();
});
