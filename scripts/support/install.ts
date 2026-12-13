// macOS user install only. Chrome's native messaging allowlist contains one public
// extension ID. No provider credentials, session cookies or client files are read.
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { extensionFiles } from "./extension.ts";
import type { Target } from "./site.ts";

const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");

async function publicId(dir: string) {
  const path = join(dir, "public.der");
  let key: Buffer;
  try {
    key = await readFile(path);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    key = publicKey.export({ type: "spki", format: "der" });
    await writeFile(path, key, { flag: "wx", mode: 0o600 });
  }
  const id = hash(key)
    .slice(0, 32)
    .replace(/./g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
  return { id, key: key.toString("base64") };
}

function script(target: Target, model: string, id: string, jev: boolean): string {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const args = [
    process.execPath,
    "scripts/support.ts",
    target.origin,
    "--as",
    target.email,
    "--model",
    model,
    ...(jev ? ["--jev"] : []),
    "--host",
    id,
  ];
  const path = `${dirname(process.execPath)}:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
  return [
    "#!/bin/zsh -f",
    "umask 077",
    `export PATH=${quote(path)}`,
    `cd ${quote(root)} || exit 1`,
    `exec ${args.map(quote).join(" ")} "$1" 3<&0 4>&1 </dev/null >/dev/null 2>/dev/null`,
    "",
  ].join("\n");
}

export async function install(
  home: string,
  target: Target,
  model: string,
  jev = false,
): Promise<{ id: string; registration: string; extension: string; wrapper: string }> {
  const library = join(home, "Library", "Application Support");
  const parent = join(library, "Dipper", "Support", hash(JSON.stringify(target)).slice(0, 16));
  const extension = join(parent, "Dipper Pi");
  const hosts = join(library, "Google", "Chrome", "NativeMessagingHosts");
  await mkdir(extension, { recursive: true, mode: 0o700 });
  await mkdir(hosts, { recursive: true, mode: 0o700 });
  const { id, key } = await publicId(parent);
  const name = `dev.dipper.support_${id}`;
  const registration = join(hosts, `${name}.json`);
  const wrapper = join(parent, "pi-host");
  const manifest = {
    name,
    description: "Dipper Pi",
    path: wrapper,
    type: "stdio",
    allowed_origins: [`chrome-extension://${id}/`],
  };
  const files = extensionFiles(target.origin, key, name);
  for (const [filename, content] of Object.entries(files)) {
    await writeFile(join(extension, filename), content, { mode: 0o600 });
  }
  await writeFile(wrapper, script(target, model, id, jev), { mode: 0o700 });
  await writeFile(registration, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  return { id, extension, registration, wrapper };
}
