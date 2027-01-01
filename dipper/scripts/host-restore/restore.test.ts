import { describe, expect, test } from "bun:test";
import type { Machine } from "../host-setup/machine.ts";
import { restore } from "./restore.ts";

const COPY = "/root/copy";
const REPO = "/srv/beta/projects/clients/beta";
const FILES: Readonly<Record<string, string>> = {
  "/etc/dipper-host/beta.json": JSON.stringify({
    client: "beta",
    timezone: "America/Denver",
    admin: "ada@example.com",
    adminRole: "developer",
    offset: 20,
    url: "https://new",
    tailscale: false,
  }),
  "/run/beta/web.conf":
    "CUBEJS_API_SECRET=new-reader\nDIPPER_AUTH_SECRET=new-key\nDIPPER_PUBLIC_URL=https://new\n",
  [`${COPY}/run/beta/web.conf`]: "CUBEJS_API_SECRET=old-reader\nDIPPER_AUTH_SECRET=old-key\n",
  [`${COPY}/run/beta/key.pem`]: "old source key",
  [`${COPY}${REPO}/.env`]: "DIPPER_PORT_OFFSET=20\n",
};

function fake(files: Readonly<Record<string, string>>) {
  const calls: { readonly line: string; readonly input: string | undefined }[] = [];
  const machine: Machine = {
    run: async (program, args, options) => {
      calls.push({ line: [program, ...args].join(" "), input: options?.input });
      return Promise.resolve(program === "id" ? "1010" : program === "hostname" ? "host-02" : "");
    },
    exists: (path) => path in files,
    read: async (path) => Promise.resolve(files[path] ?? ""),
    write: async () => Promise.resolve(),
    say: () => undefined,
  };
  const go = async () =>
    restore(machine, { client: "beta", from: COPY, stamp: "17" }).then(() => "", String);
  return { calls, go };
}

describe("getting a client back", () => {
  test("saved keys open again, and the new machine's own passwords stay", async () => {
    const { calls, go } = fake(FILES);
    expect(await go()).toBe("");
    const kept = (secret: string) =>
      calls.find(({ line }) => line.includes(`--name=beta-${secret} `))?.input;
    expect(kept("web")).toBe(
      "CUBEJS_API_SECRET=new-reader\nDIPPER_AUTH_SECRET=old-key\nDIPPER_PUBLIC_URL=https://new\n",
    );
    expect(kept("source-key")).toBe("old source key");
    const lines = calls.map(({ line }) => line).join("\n");
    expect(lines).not.toContain("old-key");
    expect(lines).toContain('DIPPER_HOST=$1/" dipper.env setup host-02');
  });

  test.each([
    ["/etc/dipper-host/beta.json", undefined, "isn't set up on this machine"],
    [`${COPY}/run/beta/key.pem`, undefined, "holds no copy of beta"],
    [`${COPY}${REPO}/.env`, "DIPPER_PORT_OFFSET=30\n", "They must match"],
  ])("with %s as %j, it is refused before anything changes", async (path, text, reason) => {
    const { [path]: _, ...others } = FILES;
    const { calls, go } = fake(text === undefined ? others : { ...others, [path]: text });
    expect(await go()).toContain(reason);
    expect(calls).toEqual([]);
  });
});
