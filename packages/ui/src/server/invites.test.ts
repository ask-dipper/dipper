import { expect, test, vi } from "vitest";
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
  await expect(invites.send(invite)).resolves.toBe(true);
  await expect(invites.send({ ...invite, to: "SAM@acme.com" })).resolves.toBe(false);
  await expect(invites.send({ ...invite, to: "li@acme.com" })).resolves.toBe(true);
  time = 61 * 60 * 1000;
  await expect(invites.send(invite)).resolves.toBe(true);
  expect(sent.map(({ to }) => to)).toEqual(["sam@acme.com", "li@acme.com", "sam@acme.com"]);
  await expect(invites.signedIn(["Maya@acme.com", "sam@acme.com"])).resolves.toEqual(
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
  await expect(invites.send(invite)).resolves.toBe(false);
  time = 61 * 60 * 1000;
  try {
    await expect(invites.send(invite)).resolves.toBe(false);
  } finally {
    delivery.reject(new Error("Test delivery failed"));
    await expect(sending).rejects.toThrow("Test delivery failed");
  }
  await expect(invites.send(invite)).resolves.toBe(true);
  await expect(invites.send(invite)).resolves.toBe(false);
  expect(sendMail).toHaveBeenCalledTimes(2);
});
