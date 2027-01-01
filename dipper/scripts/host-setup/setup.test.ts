import { privateDecrypt, publicEncrypt } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { accountOf } from "./account.ts";
import {
  askedFrom,
  copyToFrom,
  signInFrom,
  snowflakeFrom,
  tunnelFrom,
  type Asked,
} from "./choices.ts";
import {
  clientEnv,
  filesOf,
  freeOffset,
  NOTHING_DUE,
  portsAt,
  tunnelFiles,
  type Choices,
} from "./layout.ts";
import { thisMachine, type Machine } from "./machine.ts";
import { keepGiven, makePasswords, makeSourceKey } from "./secrets.ts";
import { setUp } from "./setup.ts";

const ASKED = [
  "beta",
  "--timezone",
  "America/Denver",
  "--admin",
  "ada@example.com",
  "--sign-in",
  "/root/sign-in",
  "--snowflake",
  "/root/snowflake",
];

const base64 = (text: string): string => Buffer.from(text).toString("base64");
const pem = (body: string): string =>
  `${["-----BEGIN", "PRIVATE KEY-----\n"].join(
    " ",
  )}${body}\n${["-----END", "PRIVATE KEY-----\n"].join(" ")}`;
const SNOWFLAKE_FILE = [
  "SNOWFLAKE_ACCOUNT=EXAMPLE-BETA",
  "SNOWFLAKE_DATABASE=BETA",
  "SNOWFLAKE_WAREHOUSE=LOADING",
  "SNOWFLAKE_USER=BETA_LOADER",
  "SNOWFLAKE_ROLE=BETA_WRITE",
  `SNOWFLAKE_PRIVATE_KEY_BASE64=${base64(pem("load-hush"))}`,
  "SNOWFLAKE_READER_USER=BETA_CUBE",
  "SNOWFLAKE_READER_ROLE=BETA_READ",
  `SNOWFLAKE_READER_PRIVATE_KEY_BASE64=${base64(pem("read-hush"))}`,
];

function snowflake() {
  const found = snowflakeFrom(SNOWFLAKE_FILE.join("\n"));
  if (typeof found === "string") {
    throw new Error(found);
  }
  return found;
}
const SNOWFLAKE = snowflake();

function asked(...more: readonly string[]): Asked {
  const found = askedFrom([...ASKED, ...more]);
  if (typeof found === "string") {
    throw new Error(found);
  }
  return found;
}

const CHOICES: Choices = {
  client: "beta-blankets",
  timezone: "America/Denver",
  admin: "ada@example.com",
  adminRole: "developer",
  offset: 40,
  url: "https://beta.example.com",
  tailscale: false,
  snowflake: SNOWFLAKE.names,
};

describe("what the command asks for", () => {
  test("reads the choices, and leaves the offset and address to the machine", () => {
    expect(asked()).toEqual({
      client: "beta",
      timezone: "America/Denver",
      admin: "ada@example.com",
      adminRole: undefined,
      offset: undefined,
      url: undefined,
      signIn: "/root/sign-in",
      snowflake: "/root/snowflake",
      copyTo: undefined,
      tunnel: undefined,
      dryRun: false,
    });
    expect(asked("--url", "https://beta.example.com/").url).toBe("https://beta.example.com");
  });

  test.each([
    [["Beta", ...ASKED.slice(1)], "Name the client in lowercase"],
    [["../beta", ...ASKED.slice(1)], "Name the client in lowercase"],
    [[...ASKED, "gamma"], "Name one client"],
    [[...ASKED, "--offset", "0"], "--offset"],
    [[...ASKED, "--url", "http://beta.example.com"], "--url"],
    [[...ASKED, "--url", "https://beta.example.com/app"], "--url"],
    [[...ASKED, "--timezone", "Denver"], "--timezone"],
  ])("refuses %j", (args, reason) => {
    expect(askedFrom(args)).toContain(reason);
  });
});

describe("the sign-in file", () => {
  const google = "DIPPER_GOOGLE_CLIENT_ID=id\nDIPPER_GOOGLE_CLIENT_SECRET=hush-hush";

  test("takes a whole pair", () => {
    expect(signInFrom(`# From Google\n${google}\n`)).toEqual({ lines: google.split("\n") });
  });

  test.each(["", "DIPPER_GOOGLE_CLIENT_ID=id", `${google}\nDIPPER_AUTH_SECRET=hush-hush`])(
    "refuses %j, and repeats no value",
    (text) => {
      const refused = signInFrom(text);
      expect(refused).toBeTypeOf("string");
      expect(refused).not.toContain("hush-hush");
    },
  );
});

describe("the Snowflake file", () => {
  test("gives the loading key as a file, and the reader's as Cube's settings hold it", () => {
    expect(SNOWFLAKE.loadKey).toBe(pem("load-hush"));
    expect(SNOWFLAKE.readerKey).toBe(base64(pem("read-hush")));
  });

  test.each([
    [SNOWFLAKE_FILE.slice(1), "needs SNOWFLAKE_ACCOUNT"],
    [[...SNOWFLAKE_FILE.slice(1), 'SNOWFLAKE_ACCOUNT="BETA"'], "must be a plain name"],
    [[...SNOWFLAKE_FILE.slice(0, 8), "SNOWFLAKE_READER_PRIVATE_KEY_BASE64=hush"], "PEM file"],
    [SNOWFLAKE_FILE.map((line) => line.replace("BETA_CUBE", "BETA_LOADER")), "must name two users"],
    [[...SNOWFLAKE_FILE, "PATH=hush"], "may hold only"],
  ])("refuses %j, and repeats no value", (lines, reason) => {
    const refused = snowflakeFrom(lines.join("\n"));
    expect(refused).toContain(reason);
    expect(refused).not.toContain("hush");
  });
});

describe("the copy file", () => {
  const disk = ["RESTIC_REPOSITORY=/mnt/copies", "RESTIC_PASSWORD=hush-hush"];
  const bucket = ["RESTIC_REPOSITORY=s3:https://s3.example.com/beta", "RESTIC_PASSWORD=hush-hush"];

  test("takes a folder, or a bucket with its keys", () => {
    expect(copyToFrom(disk.join("\n"))).toEqual({ lines: disk });
    const keys = ["AWS_ACCESS_KEY_ID=id", "AWS_SECRET_ACCESS_KEY=hush-hush"];
    expect(copyToFrom([...bucket, ...keys].join("\n"))).toEqual({ lines: [...bucket, ...keys] });
  });

  test("names what is missing, and repeats no value", () => {
    expect(copyToFrom(bucket.join("\n"))).toBe(
      "The copy file needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.",
    );
    const other = copyToFrom([...disk, "PATH=hush-hush"].join("\n"));
    expect(other).toContain("may hold only");
    expect(other).not.toContain("hush-hush");
  });
});

describe("the tunnel file", () => {
  test("holds a token and nothing else, and repeats none", () => {
    const token = "eyJhIjoi".repeat(12);
    expect(tunnelFrom(`${token}\n`)).toEqual({ lines: [token] });
    const refused = tunnelFrom(`TUNNEL_TOKEN=${token}\nmore`);
    expect(refused).toBeTypeOf("string");
    expect(refused).not.toContain(token);
  });
});

describe("the ports", () => {
  test("skips an offset another client has, or one with a busy port", () => {
    expect(freeOffset(new Set(), new Set())).toBe(10);
    expect(freeOffset(new Set([portsAt(20).cube]), new Set([10]))).toBe(30);
    expect(freeOffset(new Set([8410]), new Set())).toBe(20);
  });
});

describe("the files", () => {
  const files = filesOf(CHOICES, 1010, [0, 1001, 1010]);
  const text = (end: string): string => files.find(({ path }) => path.endsWith(end))?.text ?? "";

  test("keep the client's local ports to the accounts named", () => {
    expect(text(".nft")).toContain("table inet dipper_beta_blankets {");
    expect(text(".nft")).toContain(
      "{ 3040, 4040, 4790, 5472, 8120 } meta skuid != { 0, 1001, 1010 } reject",
    );
    const [served] = filesOf({ ...CHOICES, tailscale: true }, 1010, [0]);
    expect(served?.text).toContain("8120, 5210 }");
  });

  test("serve the web app where the firewall and the proxy expect it", () => {
    expect(text("beta-blankets-web.service")).toContain("DIPPER_WEB_URL=http://127.0.0.1:5210");
  });

  test("read a tunnel's visitors from the header Cloudflare sets, where the web service looks", () => {
    const [service, header] = tunnelFiles("beta-blankets");
    expect(service?.text).toContain("--token-file %d/beta-blankets-tunnel");
    expect(header?.path).toEndWith("/beta-blankets-web.service.d/tunnel.conf");
    expect(header?.text).toContain("DIPPER_CLIENT_IP_HEADER=cf-connecting-ip");
  });

  test("end a night with no new release quietly, and any other stop as a failure", () => {
    const service = text("beta-blankets-update.service");
    expect(service).toContain(`${String(NOTHING_DUE)}) exit 1;; *) exit 255;;`);
    expect(service).toContain(
      "ExecStartPre=+/usr/bin/systemctl start beta-blankets-backup.service",
    );
  });

  test("give way to the clients already running, while one restarts or updates", () => {
    for (const service of ["restart", "update"]) {
      expect(text(`beta-blankets-${service}.service`)).toContain("CPUWeight=20\nIOWeight=20\n");
    }
  });

  test("leave the client's account only what it owns", () => {
    const owned = files.filter(({ own }) => own === true).map(({ path }) => path);
    expect(owned).toHaveLength(2);
    expect(owned.every((path) => path.startsWith("/srv/beta-blankets/"))).toBe(true);
  });

  test("point the client's .env at its stack, without its secrets", () => {
    const example =
      "CUBEJS_API_SECRET=\nSNOWFLAKE_PRIVATE_KEY_BASE64=\nCUBEJS_DB_USER=\nCUBEJS_DB_SNOWFLAKE_ROLE=\nDIPPER_DAGSTER_URL=\n# A note";
    expect(clientEnv(example, CHOICES)).toBe(
      "CUBEJS_DB_USER=BETA_CUBE\nCUBEJS_DB_SNOWFLAKE_ROLE=BETA_READ\nDIPPER_DAGSTER_URL=http://127.0.0.1:3040\n# A note",
    );
  });

  test("load as the user who can write, with a key only the loads can open", () => {
    const env = text("connectors.env");
    expect(env).toContain("SNOWFLAKE_USER=BETA_LOADER\n");
    expect(env).toContain("SNOWFLAKE_PRIVATE_KEY_HOST_PATH=/run/beta-blankets/warehouse.p8\n");
    expect(text("beta-blankets-credentials.service")).toContain(
      "install -m 0400 -o 10001 -g 10001 %d/beta-blankets-warehouse-key warehouse.p8",
    );
    expect(files.map((file) => file.text).join("\n")).not.toContain("hush");
  });
});

interface Call {
  readonly line: string;
  readonly input: string | undefined;
}

/** A machine with every tool, whose files are these, and which records what is run and written. */
function fake(
  files: Readonly<Record<string, string>> = {},
  more: Readonly<Record<string, string>> = {},
) {
  const calls: Call[] = [];
  const written = new Map<string, string>();
  const said: string[] = [];
  const answers: Readonly<Record<string, string>> = {
    tailscale: JSON.stringify({ Self: { DNSName: "host-01.example.ts.net." } }),
    ss: "LISTEN 0 4096 127.0.0.1:3010 0.0.0.0:*",
    ls: "gamma.json",
    ...more,
  };
  const machine: Machine = {
    run: async (program, args, options) => {
      calls.push({ line: [program, ...args].join(" "), input: options?.input });
      return program === "id" && !("id" in answers)
        ? Promise.reject(new Error("no such user"))
        : Promise.resolve(answers[program] ?? "");
    },
    exists: (path) => path in files,
    read: async (path) => Promise.resolve(files[path] ?? ""),
    write: async (path, text) => {
      written.set(path, text);
      return Promise.resolve();
    },
    say: (text) => {
      said.push(text);
    },
  };
  return { machine, calls, written, said };
}

const SANDBOX = { "/run/dipper-sandbox/docker.sock": "" };
const CONTEXT = { commit: "abc", admins: [] };

/** Why setting beta up on this machine is refused. */
const refusal = async (machine: Machine): Promise<string> =>
  setUp(machine, asked(), { signIn: [], snowflake: SNOWFLAKE }, CONTEXT).then(
    () => "",
    (error: unknown) => String(error),
  );

describe("setting up", () => {
  test("a dry run says what it would use, and changes nothing", async () => {
    const other = { ...CHOICES, client: "gamma", offset: 20 };
    const { machine, calls, written, said } = fake({
      ...SANDBOX,
      "/etc/dipper-host": "",
      "/etc/dipper-host/gamma.json": JSON.stringify(other),
    });
    await setUp(machine, asked("--dry-run"), { signIn: [], snowflake: SNOWFLAKE }, CONTEXT);
    // Port 3010 is busy, and gamma has 20.
    expect(said.join("\n")).toContain("https://host-01.example.ts.net:8430");
    expect(written.size).toBe(0);
    const looks =
      /^(?:env (?:PATH=\S+ )?which|id|ls|ss|tailscale status|docker ps|docker inspect) /u;
    expect(calls.filter(({ line }) => !looks.test(line))).toEqual([]);
  });

  test("a machine without gVisor is refused before anything changes", async () => {
    const { machine, written } = fake();
    const run: Machine["run"] = async (program, args, options) =>
      program === "test" ? Promise.reject(new Error("no")) : machine.run(program, args, options);
    expect(await refusal({ ...machine, run })).toContain("gVisor's /usr/bin/runsc");
    expect(written.size).toBe(0);
  });

  test("the first client's setup makes the Docker for code runs", async () => {
    const { machine, calls, written } = fake();
    // Making the account needs a real one, which this machine doesn't have.
    await refusal(machine);
    expect(written.get("/etc/dipper-sandbox/daemon.json")).toContain('"default-runtime": "runsc"');
    expect(calls.map(({ line }) => line)).toContain(
      "systemctl enable --now dipper-sandbox-docker.service",
    );
  });

  test("a Docker for code runs that is already there is left as it is", async () => {
    const { machine, written } = fake(SANDBOX);
    await refusal(machine);
    expect([...written.keys()].filter((path) => path.includes("dipper-sandbox"))).toEqual([]);
  });

  test("a folder setup didn't make is left alone", async () => {
    const { machine, written } = fake({ ...SANDBOX, "/srv/beta": "" });
    expect(await refusal(machine)).toContain("that setup didn't make");
    expect(written.size).toBe(0);
  });

  test("a client that was set up otherwise is left alone", async () => {
    const saved = { ...CHOICES, client: "beta", admin: "grace@example.com" };
    const { machine, written } = fake({
      ...SANDBOX,
      "/etc/dipper-host/beta.json": JSON.stringify(saved),
    });
    expect(await refusal(machine)).toContain("with other choices");
    expect(written.size).toBe(0);
  });

  test("a client whose data is in DuckLake is refused, and another's keeps its ports", async () => {
    const { snowflake: _, ...before } = CHOICES;
    const own = fake({
      ...SANDBOX,
      "/etc/dipper-host/beta.json": JSON.stringify({ ...before, client: "beta" }),
    });
    expect(await refusal(own.machine)).toContain("in DuckLake, which this release doesn't support");
    expect(own.written.size).toBe(0);
    const other = fake({
      ...SANDBOX,
      "/etc/dipper-host": "",
      "/etc/dipper-host/gamma.json": JSON.stringify({ ...before, client: "gamma", offset: 20 }),
    });
    await setUp(other.machine, asked("--dry-run"), { signIn: [], snowflake: SNOWFLAKE }, CONTEXT);
    expect(other.said.join("\n")).toContain("https://host-01.example.ts.net:8430");
  });

  test("a first run needs its choices, and a later one only the client's name", async () => {
    const bare = askedFrom(["beta", "--dry-run"]);
    if (typeof bare === "string") {
      throw new Error(bare);
    }
    const first = fake(SANDBOX).machine;
    const refused = await setUp(first, bare, {}, CONTEXT).then(() => "", String);
    expect(refused).toContain("needs --timezone, --admin, --sign-in and --snowflake");
    const saved = JSON.stringify({ ...CHOICES, client: "beta" });
    const { machine, said } = fake({ ...SANDBOX, "/etc/dipper-host/beta.json": saved });
    await setUp(machine, bare, {}, CONTEXT);
    expect(said.join("\n")).toContain("https://beta.example.com");
  });

  test("a tunnel needs a public address", async () => {
    const { machine, written } = fake(SANDBOX);
    const tunneled = asked("--tunnel", "/root/tunnel");
    const refused = await setUp(
      machine,
      tunneled,
      { tunnel: ["token"], snowflake: SNOWFLAKE },
      CONTEXT,
    ).then(() => "", String);
    expect(refused).toContain("--url");
    expect(written.size).toBe(0);
  });

  test("a client on nightly is set up at the nightly it has", async () => {
    const { machine, calls } = fake(
      {
        ...SANDBOX,
        "/etc/dipper-host/beta.json": JSON.stringify({ ...CHOICES, client: "beta" }),
        "/etc/credstore.encrypted/beta-web": "",
        "/srv/beta/projects/clients/beta": "",
        "/srv/beta/projects/clients/beta/.env": "",
      },
      { id: "1010", setpriv: "DIPPER_VERSION=nightly\nTOOLKIT_VERSION=nightly" },
    );
    await setUp(machine, asked(), {}, CONTEXT);
    const lines = calls.map(({ line }) => line);
    const fetched = lines.filter((line) => line.includes("rev-parse --quiet --verify"));
    expect(fetched.map((line) => line.split(" ").at(-1))).toEqual([
      "nightly",
      "connectors-nightly",
    ]);
    const built = lines.find((line) => line.includes("local release"));
    expect(built).toEndWith(" connectors-nightly");
  });

  test("a step of the client's gets a session of its own, and still gives what it prints", async () => {
    const line = 'read -r word; echo "$word"; ps -o pgid= -p $$ | tr -d " "; echo $$';
    const options = { input: "hello\n", apart: true };
    const [word, group, pid] = (await thisMachine.run("bash", ["-c", line], options)).split("\n");
    expect(word).toBe("hello");
    expect(group).toBe(pid ?? "");
  });
});

describe("the credentials", () => {
  test("reach the program that encrypts them only as input, and Cube gets the reader's", async () => {
    const { machine, calls } = fake();
    await makePasswords(machine, CHOICES, {
      signIn: ["DIPPER_GOOGLE_CLIENT_SECRET=hush-hush"],
      snowflake: SNOWFLAKE,
    });
    const inputs = new Map(
      calls.map(({ line, input }) => [/--name=beta-blankets-(\S+)/u.exec(line)?.[1], input]),
    );
    const web = inputs.get("web") ?? "";
    expect(web).toContain("DIPPER_GOOGLE_CLIENT_SECRET=hush-hush");
    expect(web).toContain(`SNOWFLAKE_PRIVATE_KEY_BASE64=${SNOWFLAKE.readerKey}\n`);
    expect(web).not.toContain(base64(SNOWFLAKE.loadKey));
    expect(inputs.get("warehouse-key")).toBe(SNOWFLAKE.loadKey);
    const lines = calls.map(({ line }) => line).join("\n");
    expect(lines).not.toContain("hush");
    expect(lines).not.toContain(SNOWFLAKE.readerKey);
  });

  test("keep their passwords on a later run, and take its sign-in settings", async () => {
    const before =
      "CUBEJS_API_SECRET=kept\nDIPPER_GOOGLE_CLIENT_ID=old\nDIPPER_GOOGLE_CLIENT_SECRET=old";
    const { machine, calls } = fake(
      { "/etc/credstore.encrypted/beta-blankets-web": "" },
      { "systemd-creds": before },
    );
    await makePasswords(machine, CHOICES, { signIn: before.split("\n").slice(1) });
    expect(calls.map(({ input }) => input)).toEqual([undefined]);
    const google = ["DIPPER_GOOGLE_CLIENT_ID=new", "DIPPER_GOOGLE_CLIENT_SECRET=new"];
    await makePasswords(machine, CHOICES, { signIn: google });
    expect(calls.at(-2)?.input).toBe(`CUBEJS_API_SECRET=kept\n${google.join("\n")}\n`);
  });

  test("take a new Snowflake key on a later run, and keep the sign-in settings", async () => {
    const { machine, calls } = fake(
      { "/etc/credstore.encrypted/beta-blankets-web": "" },
      { "systemd-creds": "SNOWFLAKE_PRIVATE_KEY_BASE64=old\nDIPPER_GOOGLE_CLIENT_ID=kept" },
    );
    await makePasswords(machine, CHOICES, { snowflake: SNOWFLAKE });
    const kept = calls.map(({ input }) => input).filter((input) => input !== undefined);
    expect(kept).toEqual([
      SNOWFLAKE.loadKey,
      `DIPPER_GOOGLE_CLIENT_ID=kept\nSNOWFLAKE_PRIVATE_KEY_BASE64=${SNOWFLAKE.readerKey}\n`,
    ]);
  });

  test("keep their sign-in settings when a later run gives none, and need them at first", async () => {
    const later = fake({ "/etc/credstore.encrypted/beta-blankets-web": "" });
    await makePasswords(later.machine, CHOICES, {});
    expect(later.calls).toEqual([]);
    const first = fake();
    const refused = await makePasswords(first.machine, CHOICES, {}).then(() => "", String);
    expect(refused).toContain("--sign-in");
    expect(first.calls).toEqual([]);
  });

  test("keep where the copies go, and remember it on a later run", async () => {
    const first = fake();
    expect(await keepGiven(first.machine, { client: "beta", secret: "offsite" }, undefined)).toBe(
      false,
    );
    expect(
      await keepGiven(first.machine, { client: "beta", secret: "offsite" }, [
        "RESTIC_PASSWORD=hush-hush",
      ]),
    ).toBe(true);
    expect(first.calls[0]?.input).toBe("RESTIC_PASSWORD=hush-hush\n");
    expect(first.calls.map(({ line }) => line).join()).not.toContain("hush-hush");
    const later = fake({ "/etc/credstore.encrypted/beta-offsite": "" });
    expect(await keepGiven(later.machine, { client: "beta", secret: "offsite" }, undefined)).toBe(
      true,
    );
  });

  test("give ingestion a private key that opens what Dipper's public key locks", async () => {
    const { machine, calls } = fake();
    await makeSourceKey(machine, "beta-blankets", accountOf(machine, "beta-blankets", 1010));
    const [kept, narrowed, shared] = calls;
    expect(narrowed?.line).toBe("chmod 0600 /etc/credstore.encrypted/beta-blankets-source-key");
    expect(kept?.line).toContain("--name=beta-blankets-source-key");
    expect(shared?.line).toContain("--groups=10001");
    expect(shared?.input).toStartWith("-----BEGIN PUBLIC KEY-----\n");
    const locked = publicEncrypt(shared?.input ?? "", Buffer.from("made up"));
    expect(privateDecrypt(kept?.input ?? "", locked).toString()).toBe("made up");
    expect(calls.map(({ line }) => line).join()).not.toContain("PRIVATE KEY");
  });
});

test("a long step runs aside at low priority, and a short one as it is", async () => {
  const { machine, calls } = fake();
  const account = accountOf(machine, "beta", 1010);
  await account.run("/", "true");
  await account.run("/", "pnpm install", [], { show: true });
  expect(calls[0]?.line).toStartWith("setpriv --reuid=beta ");
  expect(calls[1]?.line).toStartWith(
    "systemd-run --quiet --scope --slice=system.slice --property=CPUWeight=20 --property=IOWeight=20 -- setpriv --reuid=beta ",
  );
});
