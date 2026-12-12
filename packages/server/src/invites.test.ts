import { expect, test, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import type { Mail } from "./email.ts";
import { inviteMail, invitesFor } from "./invites.ts";

test("the invite names who invited them and links to the sign-in page with their address", () => {
  const mail = inviteMail(
    { to: "sam+test@acme.com", from: "maya@acme.com" },
    "https://acme.dipper.app",
  );
  expect(mail.to).toBe("sam+test@acme.com");
  expect(mail.subject).toBe("maya@acme.com invited you to Dipper");
  expect(mail.text).toContain("https://acme.dipper.app/?email=sam%2Btest%40acme.com");
});

test("sends one invite an hour to each person, and says who has an account", async () => {
  const sent: Mail[] = [];
  let time = 0;
  const invites = invitesFor({
    baseUrl: "https://acme.dipper.app",
    sendMail: async (mail) => {
      sent.push(mail);
      return Promise.resolve();
    },
    hasAccount: async (email) => Promise.resolve(email === "Maya@acme.com"),
    now: () => time,
  });
  const invite = { to: "sam@acme.com", from: "maya@acme.com" };
  expect(await invites.send(invite)).toBe(true);
  expect(await invites.send({ ...invite, to: "SAM@acme.com" })).toBe(false);
  expect(await invites.send({ ...invite, to: "li@acme.com" })).toBe(true);
  time = 61 * 60 * 1000;
  expect(await invites.send(invite)).toBe(true);
  expect(sent.map(({ to }) => to)).toEqual(["sam@acme.com", "li@acme.com", "sam@acme.com"]);
  expect(await invites.signedIn(["Maya@acme.com", "sam@acme.com"])).toEqual(
    new Set(["maya@acme.com"]),
  );
});

test("a pending invite reserves the slot until delivery settles, and a failure frees it", async () => {
  let time = 0;
  const delivery = Promise.withResolvers<undefined>();
  const sendMail = vi.fn().mockReturnValueOnce(delivery.promise).mockResolvedValue(undefined);
  const invites = invitesFor({
    baseUrl: "https://acme.dipper.app",
    sendMail,
    hasAccount: async () => Promise.resolve(false),
    now: () => time,
  });
  const invite = { to: "sam@acme.com", from: "maya@acme.com" };
  const sending = invites.send(invite);
  expect(await invites.send(invite)).toBe(false);
  time = 61 * 60 * 1000;
  try {
    expect(await invites.send(invite)).toBe(false);
  } finally {
    delivery.reject(new Error("Test delivery failed"));
    expect((await rejectionOf(sending)).message).toMatch("Test delivery failed");
  }
  expect(await invites.send(invite)).toBe(true);
  expect(await invites.send(invite)).toBe(false);
  expect(sendMail).toHaveBeenCalledTimes(2);
});
