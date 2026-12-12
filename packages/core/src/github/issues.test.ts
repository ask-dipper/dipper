// Issues filed through GitHub's API, sent to a local server that stands in for GitHub.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { afterEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { githubIssues } from "./issues.ts";

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

interface Received {
  readonly path: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: unknown;
}

/** Starts a stand-in for GitHub that answers with this status and reply, and records what it gets. */
async function fakeGithub(
  status: number,
  reply: unknown,
): Promise<{ url: string; received: Received[] }> {
  const received: Received[] = [];
  const fake = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      received.push({ path: request.url, headers: request.headers, body: JSON.parse(text) });
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(reply));
    });
  });
  server = fake;
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const address = fake.address();
  if (address === null || typeof address === "string") {
    throw new Error("The server has no port.");
  }
  return { url: `http://127.0.0.1:${String(address.port)}`, received };
}

const CREATED = { html_url: "https://github.com/dipper/dipper/issues/7", number: 7, id: 1 };
const ISSUE = { title: "The chart is blank", body: "It drew nothing." };

describe("githubIssues", () => {
  it("files the issue in the repo with the token and the feedback label", async () => {
    const { url, received } = await fakeGithub(201, CREATED);
    const issues = githubIssues({ token: "github-token", repo: "dipper/dipper" }, url);
    expect(await issues.file(ISSUE)).toEqual({
      url: "https://github.com/dipper/dipper/issues/7",
      number: 7,
    });
    expect(received).toHaveLength(1);
    expect(received[0]?.path).toBe("/repos/dipper/dipper/issues");
    expect(received[0]?.headers).toMatchObject({
      authorization: "Bearer github-token",
    });
    expect(received[0]?.body).toEqual({
      title: "The chart is blank",
      body: "It drew nothing.",
      labels: ["feedback"],
    });
  });

  it("adds the client and the release to the end of the body when they are known", async () => {
    const { url, received } = await fakeGithub(201, CREATED);
    const settings = { token: "t", repo: "dipper/dipper", client: "acme", release: "abc123" };
    await githubIssues(settings, url).file(ISSUE);
    expect(received[0]?.body).toMatchObject({
      body: "It drew nothing.\nClient: acme\nRelease: abc123",
    });
  });

  it("names the status and never the token when GitHub refuses", async () => {
    const { url } = await fakeGithub(403, { message: "Resource not accessible" });
    const filing = githubIssues({ token: "github-token", repo: "dipper/dipper" }, url).file(ISSUE);
    expect(await rejectionOf(filing)).toMatchObject({
      name: "CommandError",
      code: "upstream",
      message: "GitHub didn't file the issue (403).",
    });
  });

  it("refuses a reply it can't read", async () => {
    const { url } = await fakeGithub(201, { number: "seven" });
    expect(
      (await rejectionOf(githubIssues({ token: "t", repo: "dipper/dipper" }, url).file(ISSUE)))
        .message,
    ).toMatch("GitHub sent a reply Dipper can't read.");
  });

  it("follows no redirect, so the token goes nowhere else", async () => {
    const { url, received } = await fakeGithub(307, {});
    const filing = githubIssues({ token: "secret-token", repo: "dipper/dipper" }, url).file(ISSUE);
    expect(await rejectionOf(filing)).toMatchObject({
      code: "upstream",
      message: "Can't reach GitHub.",
    });
    expect((await rejectionOf(filing)).message).not.toMatch("secret-token");
    expect(received).toHaveLength(1);
  });

  it("stops when the caller stops waiting", async () => {
    const { url, received } = await fakeGithub(201, CREATED);
    const filing = githubIssues({ token: "t", repo: "dipper/dipper" }, url).file(
      ISSUE,
      AbortSignal.abort(),
    );
    expect(await rejectionOf(filing)).toMatchObject({ code: "upstream" });
    expect(received).toHaveLength(0);
  });
});
