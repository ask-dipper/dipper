// Sign-in links through Postmark's email API, sent to a local server that stands in for Postmark.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { afterEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { postmark } from "./email.ts";
import { portOf } from "../test/http-harness.ts";

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

interface Received {
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
}

/** Starts a stand-in for Postmark that answers with this status, and records what it gets. */
async function fakePostmark(status: number): Promise<{ url: string; received: Received[] }> {
  const received: Received[] = [];
  const fake = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      received.push({ headers: request.headers, body: JSON.parse(text) });
      response.writeHead(status, { "content-type": "application/json" }).end("{}");
    });
  });
  server = fake;
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const port = portOf(fake);
  return { url: `http://127.0.0.1:${String(port)}/email`, received };
}

describe("postmark", () => {
  it("sends the link from the configured address, with the server token", async () => {
    const { url, received } = await fakePostmark(200);
    const send = postmark("server-token", "Dipper <sign-in@dipper.example>", url);
    await send("sam@acme.com", "https://acme.dipper.example/api/auth/magic-link/verify?token=t");
    expect(received).toHaveLength(1);
    expect(received[0]?.headers["x-postmark-server-token"]).toBe("server-token");
    expect(received[0]?.body).toMatchObject({
      From: "Dipper <sign-in@dipper.example>",
      To: "sam@acme.com",
      Subject: "Sign in to Dipper",
    });
    expect(JSON.stringify(received[0]?.body)).toContain(
      "https://acme.dipper.example/api/auth/magic-link/verify?token=t",
    );
  });

  it("throws when Postmark refuses the email, so the person isn't told it's on its way", async () => {
    const { url } = await fakePostmark(422);
    const send = postmark("server-token", "sign-in@dipper.example", url);
    expect((await rejectionOf(send("sam@acme.com", "https://x.example/link"))).message).toMatch(
      "Postmark didn't send the sign-in email (422).",
    );
  });
});
