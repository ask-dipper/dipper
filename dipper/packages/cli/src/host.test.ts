// `dipper host <verb>` starts the machine's scripts and passes on what it was given.
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import { needsStack } from "./arguments.ts";
import { main } from "./cli.ts";
import type { HostRun } from "./host.ts";

const run = async (...args: string[]) => runIn({}, ...args);

async function runIn(env: Record<string, string>, ...args: string[]) {
  const started: HostRun[] = [];
  const printed: string[] = [];
  const print = (text: string) => {
    printed.push(text);
  };
  const start = async (each: HostRun) => {
    started.push(each);
    return Promise.resolve(7);
  };
  const code = await main(["host", ...args], { env, out: print, err: print, start });
  return {
    code,
    text: printed.join("\n"),
    command: started[0]?.args.slice(2),
    cwd: started[0]?.cwd,
  };
}

describe("dipper host", () => {
  it.each([
    [
      ["new", "../clients/juno", "--offset", "3"],
      ["node", "scripts/client-new.ts"],
    ],
    [
      ["setup", "juno", "--dry-run"],
      ["node", "scripts/host-setup/main.ts"],
    ],
    [["restart", "juno", "--nightly-commit", "abc"], ["stack/restart.sh"]],
    [
      ["update", "juno", "--reviewed", "0.13.0"],
      ["node", "scripts/host-update/main.ts"],
    ],
    [
      ["restore", "juno", "/root/juno"],
      ["node", "scripts/host-restore/main.ts"],
    ],
    [["stack"], ["stack/client.sh", "stack/up.sh"]],
    [["web", "--chat", "juno"], ["stack/web.sh"]],
    [["tunnel"], ["scripts/tunnel.sh"]],
    [
      ["backup", "--to", "/srv/backups"],
      ["stack/client.sh", "bash", "stack/backup.sh"],
    ],
    [
      ["thread", "865", "--full"],
      ["node", "scripts/thread/main.ts"],
    ],
    [["feedback-setup"], ["bash", "scripts/feedback-setup.sh"]],
  ])("%j starts its script and gives its exit code", async ([verb = "", ...rest], script) => {
    expect(await run(verb, ...rest)).toMatchObject({ code: 7, command: [...script, ...rest] });
  });

  it("names the client a stack script runs for, and runs a client's own check there", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-client-"));
    expect(await run("backup", "--client", dir, "--to", "/srv/b")).toMatchObject({
      command: [
        `DIPPER_CLIENT_DIR=${dir}`,
        ...["stack/client.sh", "bash", "stack/backup.sh", "--to", "/srv/b"],
      ],
    });
    expect(await run("lake-reader", "--client", dir, "disk", "juno_lake")).toMatchObject({
      command: [`DIPPER_CLIENT_DIR=${dir}`, "stack/lake-reader.sh", "disk", "juno_lake"],
    });
    expect(await run("check", dir)).toMatchObject({ command: ["./check"], cwd: dir });
    expect(await run("doctor", dir)).toMatchObject({
      command: ["node", "scripts/doctor/main.ts", dir],
    });
    expect(await run("doctor")).toMatchObject({ code: 2, command: undefined });
  });

  it("finds a client by its name in the clients folder", async () => {
    const clients = await mkdtemp(join(tmpdir(), "dipper-clients-"));
    const juno = join(clients, "juno");
    await mkdir(juno);
    const env = { DIPPER_CLIENTS_DIR: clients };
    expect(await runIn(env, "backup", "--client", "juno")).toMatchObject({
      command: [`DIPPER_CLIENT_DIR=${juno}`, "stack/client.sh", "bash", "stack/backup.sh"],
    });
    expect(await runIn(env, "check", "juno")).toMatchObject({ command: ["./check"], cwd: juno });
    // Unset, it is the folder beside the repo, as stack/restart.sh and stack/web.sh find it.
    const beside = resolve(import.meta.dirname, "../../../../../clients/no-such-client");
    expect((await run("check", "no-such-client")).text).toContain(`there is no ${beside}.`);
  });

  it("starts nothing for an unknown verb or client", async () => {
    const unknown = await run("reboot");
    expect(unknown).toMatchObject({ code: 2, command: undefined });
    expect(unknown.text).toContain("There is no host verb named reboot.");
    const nobody = await run("stack", "--client", "no-such-client");
    expect(nobody).toMatchObject({ code: 2, command: undefined });
    expect(nobody.text).toContain("no-such-client is not a client folder");
  });

  it("explains a verb without starting it, and refuses a mistyped option", async () => {
    const asked = await run("stack", "--help");
    expect(asked).toMatchObject({ code: 0, command: undefined });
    expect(asked.text).toContain("Usage: dipper host stack [--client <client>]");
    expect(await run("check", "-h")).toMatchObject({ code: 0, command: undefined });
    expect(await run("stack", "--cleint", "juno")).toMatchObject({ code: 2, command: undefined });
  });

  it("lists its verbs, and loads no stack settings for them", async () => {
    expect((await run()).text).toContain("backup [--client <client>] [--to <folder>]");
    expect(needsStack(["host", "restart", "juno"])).toBe(false);
  });
});
