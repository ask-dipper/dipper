import { expect, it } from "bun:test";
import { senderIn, type TurnEntry } from "./sender.ts";

const MAYA = "maya@acme.com";
const SAM = "sam@acme.com";

const said = (by?: string): TurnEntry => ({
  kind: "dipper.message",
  data: { text: "Hi", ...(by === undefined ? {} : { by }) },
});
const followed = (by: string, carried: boolean): TurnEntry => ({
  kind: "dipper.followed",
  data: { line: "Check ended", carried, by },
});

// Each transcript is oldest first.
it.each([
  ["the newest message's sender", [said(MAYA), said(SAM)], SAM],
  ["the owner, for a message from before chats were shared", [said(SAM), said()], MAYA],
  ["the owner, for one Pi placed as its own", [said(SAM), { kind: "pi.user" }], MAYA],
  ["the owner, before anyone wrote", [], MAYA],
  ["whoever started the run a turn carries on from", [said(MAYA), followed(SAM, true)], SAM],
  ["nobody new, when a followed run only added its line", [said(MAYA), followed(SAM, false)], MAYA],
  ["nobody new, for an entry that starts no turn", [said(SAM), { kind: "dipper.notice" }], SAM],
] as const)("gives a turn the access of %s", async (_name, entries, sender) => {
  expect(await senderIn(entries.toReversed(), MAYA)).toBe(sender);
});
