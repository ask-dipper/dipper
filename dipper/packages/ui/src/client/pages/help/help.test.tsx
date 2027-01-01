import type { UsageStatus } from "@dipper/core/browser";
import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { MAYA } from "../../../../stories/sample.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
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
