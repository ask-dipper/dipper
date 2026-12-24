import { expect, it } from "bun:test";
import { requestFrom } from "./intent.ts";

const me = "maya@acme.com";
const to = "dev@acme.com";
const directory = {
  groups: [],
  people: [
    { email: me, handle: "@maya" },
    { email: to, handle: "@dev" },
    { email: "sam@acme.com", handle: "@sam" },
  ],
};
it("turns a direct ask into a request to one person, preserving the sender’s words", () => {
  for (const text of [
    "@dev can you look into this?",
    "@Dev, could you please check the missing orders?",
    "Orders stopped on Saturday. @dev please investigate!",
    "Hey @dev, would you take a look at /apps/sales?",
    "Can you find out why revenue dropped, @dev?",
    "@dev can you review https://example.com/@sam?",
    "https://example.com/@sam @dev can you look into this?",
    "/apps/weekly-sales @dev could you check these orders?",
    "https://example.com/orders /apps/weekly-sales @dev please investigate",
    "@dev look into https://example.com/orders",
    "@dev, can you reload Saturday's orders?",
    "@dev can you look into this?\nhttps://example.com/orders",
    "Hey, @dev, can you check the weekend?",
    "@dev — can you look into this?",
    "@dev could you double-check the count?",
    "@dev would you mind taking a look?",
    "Can @dev check these numbers?",
    "@dev please send the revised report.",
    "@dev can you help me with this?",
    "@dev can you help with Shopify orders?",
    "@dev would you mind checking the order numbers?",
    "Can you look into this, @dev?\nThe weekend data is missing.",
    "@dev any chance you can check the order count?",
    "I noticed a drop, @dev can you look into this?",
    "@dev could you pull last week's orders?",
  ]) {
    expect(requestFrom(text, directory, me)).toEqual({ to, investigation: text });
  }
});

it("leaves conversation, quotes, mixed audiences, links and unclear asks as ordinary text", () => {
  for (const text of [
    "@dev thanks!",
    "@dev I’ll look into this",
    "@dev can you see this?",
    "@dev did you look into this?",
    "@dev can you check in tomorrow?",
    "@dev don’t investigate this",
    "@dev looking into this now.",
    "@dev, checking on it now.",
    "@dev investigating this now, thanks for flagging.",
    "@dev, fix is live.",
    "@dev review is complete.",
    "@dev check-in moved to Monday.",
    "@dev, review meeting today.",
    "@dev can you check-in tomorrow?",
    "@dev do you mind if I check?",
    "> @dev can you look into this?",
    "@dev check this out!",
    "@dev investigation ready.",
    "She wrote:\n@dev can you check this?",
    "For example:\n@dev can you look into this?",
    "@dev can you look into this? Actually, never mind.",
    "@dev would you mind checking in tomorrow?",
    "@dev can you not investigate this?",
    "She said “@dev can you look into this?”",
    "Someone asked @dev can you look into this?",
    "@dev and @sam can you look into this?",
    "@dev can you look into this with @sam?",
    "@dev ask @Dipper to investigate",
    "@Dipper please check the chart",
    "@maya can you investigate this?",
    "@other can you investigate this?",
    "https://example.com/@dev can you look into this?",
    "https://example.com/orders @dev looks good!",
    "Someone asked @dev to review https://example.com/orders",
    "dev@dev can you look into this?",
    `@dev can you investigate ${"x".repeat(2000)}`,
  ]) {
    expect(requestFrom(text, directory, me)).toBeUndefined();
  }
});
