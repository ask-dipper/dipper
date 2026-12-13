import { join } from "node:path";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { withWriteLock } from "../repo/lock.ts";
import { removeKey, saveCredential } from "../sources/credential-files.ts";
import { expectEncrypted } from "../test/source-encryption.ts";
import { KEY, setUp } from "../test/sources.ts";

const source = { source: KEY.source };

it.each([
  ["source.key.set", { ...KEY, values: { api_key: "pk_replacement" } }],
  ["source.key.remove", source],
] as const)(
  "leaves the key alone when %s stops waiting for a workspace change",
  async (name, input) => {
    const { context, repoDir, settingsDir } = await setUp();
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
    await withWriteLock(repoDir, async () => {
      const stopped = { ...context, signal: AbortSignal.abort() };
      expect(await runCommand(name, input, stopped)).toMatchObject({
        ok: false,
        error: { code: "upstream" },
      });
    });
    await expectEncrypted(join(settingsDir, KEY.confirmed.file), KEY.values);
  },
);

it.each([
  ["removed", "invalid_input"],
  ["replaced", "conflict"],
] as const)(
  "refuses when the key is %s while source.add prepares the schedule",
  async (change, code) => {
    const { context, repoDir, clientYaml, loads, settingsDir } = await setUp();
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
    const before = await clientYaml();
    const preparing = Promise.withResolvers<undefined>();
    let adding: ReturnType<typeof runCommand> | undefined;
    await withWriteLock(repoDir, async () => {
      adding = runCommand("source.add", source, {
        ...context,
        now: () => {
          preparing.resolve(undefined);
          return context.now();
        },
      });
      await preparing.promise;
      if (change === "removed") {
        await removeKey(settingsDir, KEY.confirmed.file);
      } else {
        const note = {
          setBy: "sam@acme.com",
          setAt: context.now().toISOString(),
          hosts: KEY.confirmed.hosts,
        };
        await saveCredential(
          settingsDir,
          KEY.confirmed.file,
          { api_key: "pk_replacement" },
          JSON.stringify(note),
        );
      }
    });
    expect(await adding).toMatchObject({ ok: false, error: { code } });
    expect(await clientYaml()).toBe(before);
    expect(loads.reload).not.toHaveBeenCalled();
  },
);
