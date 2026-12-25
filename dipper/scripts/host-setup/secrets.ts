// Makes a client's credentials. Each is encrypted for this machine as it is made, and only memory
// ever holds it in the clear.
import { randomBytes } from "node:crypto";
import {
  CONTAINER_USER,
  CREDENTIALS,
  credentialPath,
  placesOf,
  type Choices,
  type Secret,
} from "./layout.ts";
import { SIGN_IN_NAMES } from "./choices.ts";
import type { Machine } from "./machine.ts";

const random = (): string => randomBytes(32).toString("hex");

async function keep(machine: Machine, client: string, secret: Secret, text: string): Promise<void> {
  const path = credentialPath(client, secret);
  await machine.run("systemd-creds", ["encrypt", `--name=${client}-${secret}`, "-", path], {
    input: text,
  });
}

/** A later run's sign-in settings replace the first's. The passwords stay: databases hold them. */
async function updateSignIn(
  machine: Machine,
  client: string,
  signIn: readonly string[],
): Promise<void> {
  const args = ["decrypt", `--name=${client}-web`, credentialPath(client, "web"), "-"];
  const before = (await machine.run("systemd-creds", args)).trim().split("\n");
  const own = before.filter((line) => !SIGN_IN_NAMES.includes(line.split("=")[0] ?? ""));
  const after = [...own, ...signIn];
  if (after.join("\n") !== before.join("\n")) {
    await keep(machine, client, "web", `${after.join("\n")}\n`);
  }
}

/**
 * The passwords and sign-in settings. The web app's credential is written last, so having it means
 * having them all.
 */
export async function makePasswords(
  machine: Machine,
  { client, url }: Choices,
  signIn: readonly string[],
): Promise<void> {
  if (machine.exists(credentialPath(client, "web"))) {
    await updateSignIn(machine, client, signIn);
    return;
  }
  await machine.run("install", ["-d", "-m", "0700", CREDENTIALS]);
  const reader = random();
  await keep(machine, client, "catalog", `${random()}\n`);
  await keep(machine, client, "reader", `${reader}\n`);
  await keep(machine, client, "dagster", `DAGSTER_POSTGRES_PASSWORD=${random()}\n`);
  const web = [
    `CUBEJS_API_SECRET=${random()}`,
    `PGPASSWORD=${reader}`,
    `DIPPER_AUTH_SECRET=${random()}`,
    `DIPPER_PUBLIC_URL=${url}`,
    ...signIn,
  ];
  await keep(machine, client, "web", `${web.join("\n")}\n`);
}

const TOOL = "analytics_ingestion.kit.prepare_settings";

/**
 * The key pair source keys are encrypted with (connectors/docs/encrypted-source-settings.md). Dipper
 * gets the public half and ingestion alone the private one. The folder is made whole beside the
 * client's, then moved in, so root writes nothing through a folder the client's account can change.
 */
export async function makeSourceKey(
  machine: Machine,
  client: string,
  { uid, image }: { readonly uid: number; readonly image: string },
): Promise<void> {
  const { settings } = placesOf(client);
  const publicKey = `${settings}/source-settings.pub`;
  if (machine.exists(publicKey)) {
    return;
  }
  const work = await machine.run("mktemp", ["-d", "-p", "/run", "dipper-setup.XXXXXXXX"]);
  // Beside the client's folder, so one rename puts the finished folder in place.
  const ready = await machine.run("mktemp", ["-d", "-p", "/srv", ".dipper-setup.XXXXXXXX"]);
  const container = String(CONTAINER_USER);
  const tool = async (mounts: readonly string[], ...args: readonly string[]) =>
    machine.run("docker", [
      ...["run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL"],
      ...["--entrypoint", "python"],
      ...mounts.flatMap((mount) => ["--mount", `type=bind,${mount}`]),
      ...[image, "-m", TOOL, ...args],
    ]);
  try {
    const owned = ["-d", "-m", "0700", "-o", container, "-g", container];
    await machine.run("install", [...owned, `${work}/private`, `${work}/none`, `${work}/next`]);
    await tool([`src=${work}/private,dst=/private`], "create-key", "/private/key.pem");
    await tool(
      [
        `src=${work}/none,dst=/input,readonly`,
        `src=${work}/next,dst=/output`,
        `src=${work}/private/key.pem,dst=/key.pem,readonly`,
      ],
      ...["prepare", "/input", "/output", "/key.pem"],
    );
    const name = `--name=${client}-source-key`;
    const pem = `${work}/private/key.pem`;
    await machine.run("systemd-creds", [
      "encrypt",
      name,
      pem,
      credentialPath(client, "source-key"),
    ]);
    // New files take the folder's group, which is how ingestion reads the keys Dipper saves.
    const shared = ["-o", String(uid), "-g", container];
    const folder = `${ready}/source-settings`;
    await machine.run("install", ["-d", "-m", "2750", ...shared, folder]);
    const made = `${work}/next/source-settings.pub`;
    await machine.run("install", ["-m", "0640", ...shared, made, `${folder}/source-settings.pub`]);
    await machine.run("mv", ["-T", folder, settings]);
  } finally {
    await machine.run("rm", ["-rf", work, ready]);
  }
}
