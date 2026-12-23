import { rejects } from "node:assert/strict";
import { createServer } from "node:http";
import { expect, it } from "bun:test";
import { githubIssues } from "./issues.ts";

it("checks private visibility before every issue and sends no report to a public repo", async () => {
  const requests: string[] = [];
  let visibility = "private";
  const server = createServer((request, response) => {
    requests.push(`${request.method ?? ""} ${request.url ?? ""}`);
    request.resume();
    response.end(
      JSON.stringify(
        request.method === "GET"
          ? { visibility }
          : { html_url: "https://example.org/1", number: 1 },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("No test port");
    }
    const filer = githubIssues(
      { repo: "team/inbox", token: "fake" },
      `http://127.0.0.1:${String(address.port)}`,
    );
    const issue = { title: "Blank chart", body: "After refresh" };
    expect(await filer.file(issue)).toMatchObject({ number: 1 });
    visibility = "public";
    await rejects(filer.file(issue), /private/);
    expect(requests).toEqual([
      "GET /repos/team/inbox",
      "GET /repos/team/inbox/labels/feedback",
      "POST /repos/team/inbox/issues",
      "GET /repos/team/inbox",
    ]);
  } finally {
    server.close();
  }
});
