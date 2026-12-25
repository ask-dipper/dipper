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
import type { Machine } from "./machine.ts";

const random = (): string => randomBytes(32).toString("hex");

async function keep(machine: Machine, client: string, secret: Secret, text: string): Promise<void> {
  const path = credentialPath(client, secret);
  await machine.run("systemd-creds", ["encrypt", `--name=${client}-${secret}`, "-", path], {
    input: text,
  });
}

/**
 * The passwords and sign-in settings. The web app's credential is written last, so having it means
 * having them all, and a later run makes no new ones: the databases keep the first.
 */
export async function makePasswords(
  machine: Machine,
  { client, url }: Choices,
  signIn: readonly string[],
): Promise<void> {
  if (machine.exists(credentialPath(client, "web"))) {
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
 * gets the public half, which is put in place last, and ingestion alone the private one.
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
    await machine.run("install", ["-d", "-m", "2750", ...shared, settings]);
    const made = `${work}/next/source-settings.pub`;
    await machine.run("install", ["-m", "0640", ...shared, made, publicKey]);
  } finally {
    await machine.run("rm", ["-rf", work]);
  }
}
