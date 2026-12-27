import { expect, it } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";
import { InviteDialog } from "./invite.tsx";
import { namesOf, nameIn } from "./sharing.ts";

const crowd = Array.from({ length: 21 }, (_, index) => ({
  email: `p${String(index)}@acme.com`,
  name: `Person ${String(index)}`,
  teams: index < 2 ? ["Finance"] : ["Everyone else"],
}));

function open() {
  const invited: (readonly string[])[] = [];
  const chat = sampleChatController({
    current: "c1",
    people: async () => Promise.resolve(crowd),
    invite: async (_id, people) => {
      invited.push(people);
      return Promise.resolve();
    },
  });
  render(<InviteDialog chat={chat} conversation="c1" onClose={() => undefined} />);
  return invited;
}

it("invites a team's people after saying what they will see", async () => {
  const invited = open();
  fireEvent.click(await screen.findByText("Everyone in Finance"));
  expect(screen.getByText(/will see everything in this chat/u).textContent).toContain(
    "Person 0 and Person 1",
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Invite 2 people" }));
    await Promise.resolve();
  });
  expect(invited).toEqual([["p0@acme.com", "p1@acme.com"]]);
});

it("holds twenty people at most", async () => {
  open();
  fireEvent.click(await screen.findByText("Everyone in Finance"));
  fireEvent.click(screen.getByText("Everyone in Everyone else"));
  expect(screen.getByText(/This would make 22/u)).toBeDefined();
  expect(screen.getByRole("button", { name: "Invite 21 people" })).toHaveProperty("disabled", true);
});

it("tells apart two people with the same first name", () => {
  const people = [
    { email: "sam@acme.com", name: "Sam Lee" },
    { email: "sam.o@acme.com", name: "Sam Ortiz" },
    { email: "priya@acme.com", name: "Priya Shah" },
  ];
  expect(nameIn({ people, you: "x@acme.com" }, "sam@acme.com")).toBe("Sam Lee");
  expect(nameIn({ people, you: "x@acme.com" }, "priya@acme.com")).toBe("Priya");
  expect(namesOf([...people, ...people])).toBe("Sam Lee, Sam Ortiz and 4 others");
});
