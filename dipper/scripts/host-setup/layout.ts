// Where one client's hosting lives on its Linux machine: its account, folders, ports, services and
// the text of each file `dipper host setup` writes. Nothing here reads or changes the machine.
import { join } from "node:path";

/** The client's Snowflake, by name. The keys are credentials, never here. */
export interface SnowflakeNames {
  readonly account: string;
  readonly database: string;
  readonly warehouse: string;
  /** Who loads and builds. Its role can write to the database. */
  readonly user: string;
  readonly role: string;
  /** Who Cube reads as. Its role can only read. */
  readonly readerUser: string;
  readonly readerRole: string;
}

/** What the person setting a client up decides. The rest follows from it. */
export interface Choices {
  /** The client's name, and its account's. */
  readonly client: string;
  readonly timezone: string;
  readonly admin: string;
  readonly adminRole: string;
  /** Added to Acme's ports, so clients share a machine. */
  readonly offset: number;
  /** The HTTPS address people sign in at. */
  readonly url: string;
  /** Whether this machine's Tailscale serves that address. */
  readonly tailscale: boolean;
  readonly snowflake: SnowflakeNames;
}

/** One file, and who may read it. */
export interface HostFile {
  readonly path: string;
  readonly text: string;
  readonly mode: number;
  /** The client's account owns it and writes it. Left out, root does. */
  readonly own?: true;
}

export type Ports = Readonly<
  Record<"dagster" | "cube" | "proxy" | "web" | "postgres" | "docs", number>
>;

export const portsAt = (offset: number): Ports => ({
  dagster: 3000 + offset,
  cube: 4000 + offset,
  proxy: 4750 + offset,
  web: 5170 + offset,
  postgres: 5432 + offset,
  docs: 8080 + offset,
});

/** The port Tailscale serves a client's web app on. */
export const tailscalePort = (offset: number): number => 8400 + offset;

const TENS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

/** The first of these offsets whose ports are all free. Tens make a client's ports easy to spot. */
export function freeOffset(
  busy: ReadonlySet<number>,
  taken: ReadonlySet<number>,
  offsets: readonly number[] = TENS,
): number | undefined {
  return offsets.find(
    (offset) =>
      !taken.has(offset) &&
      [...Object.values(portsAt(offset)), tailscalePort(offset)].every((port) => !busy.has(port)),
  );
}

/** The account Dipper Connectors' containers run as. */
export const CONTAINER_USER = 10_001;
/** The Docker daemon that runs Dipper's code and nothing else. */
export const SANDBOX_SOCKET = "/run/dipper-sandbox/docker.sock";
/** Holds the choices each client on this machine was set up with, and no secret. */
export const REGISTRY = "/etc/dipper-host";
export const CREDENTIALS = "/etc/credstore.encrypted";
const UNITS = "/etc/systemd/system";
/** Where the client's programs are looked up. */
export const PATH = "/usr/local/bin:/usr/bin:/bin";

export type Secret = "warehouse-key" | "dagster" | "source-key" | "web" | "offsite" | "tunnel";

/** The client's paths and names, which every step and file below shares. */
export interface Places {
  readonly home: string;
  /** Dipper's data folder. */
  readonly data: string;
  readonly connectors: string;
  readonly checkout: string;
  readonly repo: string;
  readonly settings: string;
  /** Where Dipper leaves a function's result for ingestion to load. */
  readonly results: string;
  /** Where the credentials are while the machine runs, in memory alone. */
  readonly secrets: string;
  readonly registry: string;
  readonly firewall: string;
  readonly userUnits: string;
  readonly webService: string;
  readonly restartService: string;
  readonly updateService: string;
  /** Names the versions whose upgrade steps a person says they did. */
  readonly reviewed: string;
  /** The script that copies the client off this machine. */
  readonly offsite: string;
}

export function placesOf(client: string): Places {
  const home = `/srv/${client}`;
  const data = `${home}/.dipper/clients/${client}`;
  const loads = `${data}/connectors`;
  return {
    home,
    data,
    connectors: loads,
    checkout: `${home}/projects/dipper`,
    repo: `${home}/projects/clients/${client}`,
    settings: `${loads}/source-settings`,
    results: `${loads}/function-results`,
    secrets: `/run/${client}`,
    registry: `${REGISTRY}/${client}.json`,
    firewall: `${REGISTRY}/${client}.nft`,
    userUnits: `${home}/.config/systemd/user`,
    webService: `${client}-web.service`,
    restartService: `${client}-restart.service`,
    updateService: `${client}-update.service`,
    reviewed: `${REGISTRY}/${client}.reviewed`,
    offsite: `${REGISTRY}/${client}.offsite`,
  };
}

export const credentialPath = (client: string, secret: Secret): string =>
  `${CREDENTIALS}/${client}-${secret}`;

/** The services to turn on, in the order a start of the machine needs them. */
export const servicesOf = (client: string): readonly string[] => [
  `${client}-credentials.service`,
  `${client}-private.service`,
  `${client}-backup.timer`,
  `${client}-update.timer`,
];

const credentials = (client: string): string => `[Unit]
Description=Prepare ${client}'s credentials in memory before its containers start
Before=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
RuntimeDirectory=${client}
RuntimeDirectoryMode=0711
# A load that starts during a restart still finds its key.
RuntimeDirectoryPreserve=restart
WorkingDirectory=/run/${client}
UMask=0077
${["web", "dagster", "warehouse-key", "source-key"]
  .map((secret) => `LoadCredentialEncrypted=${client}-${secret}`)
  .join("\n")}
ExecStart=install -m 0400 -o ${client} -g ${client} %d/${client}-web web.conf
ExecStart=install -m 0400 %d/${client}-dagster dagster.conf
ExecStart=install -m 0400 -o ${String(CONTAINER_USER)} -g ${String(CONTAINER_USER)} %d/${client}-warehouse-key warehouse.p8
ExecStart=install -m 0400 -o ${String(CONTAINER_USER)} -g ${String(CONTAINER_USER)} %d/${client}-source-key key.pem
[Install]
WantedBy=multi-user.target
`;

const privatePorts = (client: string): string => `[Unit]
Description=Keep ${client}'s local ports from other accounts
Before=docker.service
After=ufw.service
[Service]
Type=oneshot
ExecStart=/usr/sbin/nft -f ${placesOf(client).firewall}
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
`;

/**
 * Every account can reach this machine's loopback ports and its containers' own addresses, and
 * Dagster has no sign-in. The web app has one, and a proxy of yours has an account of its own.
 */
const firewall = ({ client, offset, tailscale }: Choices, accounts: readonly number[]): string => {
  const table = `inet dipper_${client.replaceAll("-", "_")}`;
  const { web: webPort, ...others } = portsAt(offset);
  const ports = [...Object.values(others), ...(tailscale ? [webPort] : [])].join(", ");
  return `table ${table}
delete table ${table}
table ${table} {
 chain local_clients {
  type filter hook output priority -110; policy accept;
  ip daddr 127.0.0.1 tcp dport { ${ports} } meta skuid != { ${accounts.join(", ")} } reject
  oifname "br-*" tcp dport 3000 meta skuid != 0 reject
 }
}
`;
};

/** The client's .env with the two secrets Cube reads, for as long as a restart takes. */
const cubeSettings = (client: string): string => {
  const { repo, secrets } = placesOf(client);
  return `[Unit]
Description=Hold ${client}'s Cube settings in memory during a restart
Requires=${client}-credentials.service
After=${client}-credentials.service
StopWhenUnneeded=yes
[Service]
User=${client}
Type=oneshot
RemainAfterExit=yes
RuntimeDirectory=${client}-cube-config
RuntimeDirectoryMode=0700
UMask=0077
ExecStart=/bin/bash -ec "{ cat ${repo}/.env; grep -E '^(CUBEJS_API_SECRET|SNOWFLAKE_PRIVATE_KEY_BASE64)=' ${secrets}/web.conf; } > /run/${client}-cube-config/client.conf"
`;
};

/** For installs and builds, so they don't take the processor from the clients already running. */
export const GIVES_WAY = ["CPUWeight=20", "IOWeight=20"] as const;

/** A service that restarts the client's stacks, as its account, which has no Docker elsewhere. */
const stackService = (client: string, uid: number, about: string, start: string): string => {
  const { checkout, repo, secrets } = placesOf(client);
  const needs = `docker.service user@${String(uid)}.service ${client}-private.service ${client}-cube-config.service`;
  const containers = ["postgres", "transformations", "ingestion", "webserver", "daemon"]
    .map((service) => `analytics-${client}-${service}-1`)
    .join(" ");
  return `[Unit]
Description=${about}
Requires=${needs}
After=${needs}
[Service]
Type=oneshot
User=${client}
SupplementaryGroups=docker
UMask=0022
${GIVES_WAY.join("\n")}
WorkingDirectory=${checkout}/dipper
EnvironmentFile=${secrets}/dagster.conf
Environment=XDG_RUNTIME_DIR=/run/user/${String(uid)} DIPPER_ENV_FILE=${secrets}/web.conf
Environment=PATH=${PATH}
BindReadOnlyPaths=/run/${client}-cube-config/client.conf:${repo}/.env
${start}
ExecStopPost=/usr/bin/docker update --restart unless-stopped ${containers}
`;
};

const restart = (client: string, uid: number): string =>
  stackService(
    client,
    uid,
    `Restart ${client} from its pinned Dipper and Dipper Connectors releases`,
    `TimeoutStartSec=40min
ExecStart=/bin/bash -ec "pnpm client:restart ${client}"`,
  );

/** What `host update --due` exits with when there is nothing newer. */
export const NOTHING_DUE = 3;

/**
 * On a night with no new release, ExecCondition ends it there without a failure, which it does for
 * any code from 1 to 254. So only that one code gets there. Only root can start the backup.
 */
const update = (client: string, uid: number): string => {
  // systemd splits an unbraced variable into words, and drops one that isn't set.
  const command = `node scripts/host-update/main.ts ${client} $DIPPER_REVIEWED`;
  return stackService(
    client,
    uid,
    `Move ${client} to the latest stable releases of Dipper and Dipper Connectors`,
    `EnvironmentFile=-${placesOf(client).reviewed}
TimeoutStartSec=5h
ExecCondition=/bin/bash -c "${command} --due; case $$? in 0) exit 0;; ${String(NOTHING_DUE)}) exit 1;; *) exit 255;; esac"
ExecStartPre=+/usr/bin/systemctl start ${client}-backup.service
ExecStart=/usr/bin/env ${command}`,
  );
};

const BACKUPS_KEPT = 7;

/**
 * Copies the client's chats, accounts and data folder, and keeps the last few. It runs each night
 * from files the client's account can change, so that account gets no Docker: root copies the
 * database and hands it over.
 */
const backup = (client: string): string => {
  const { home, repo, checkout, secrets } = placesOf(client);
  const folder = `${home}/.dipper/backups/daily`;
  const postgres = `dipper-${client}-postgres-1`;
  const dump = `/run/${client}-backup/database.dump`;
  const env = `env -i HOME=${home} PATH=${PATH} DIPPER_ENV_FILE=${secrets}/web.conf DIPPER_CLIENT_DIR=${repo}`;
  // Each copy's folder is named by its time, so the oldest sort first.
  const prune = `cd ${folder} && ls -d 20*Z | head -n -${String(BACKUPS_KEPT)} | xargs -r rm -rf --`;
  return `[Unit]
Description=Back up ${client}'s Dipper chats, accounts and data on this machine
Requires=docker.service ${client}-credentials.service
After=docker.service ${client}-credentials.service
[Service]
Type=oneshot
RuntimeDirectory=${client}-backup
RuntimeDirectoryMode=0700
UMask=0077
WorkingDirectory=${checkout}/dipper
TimeoutStartSec=1h
ExecStart=/bin/bash -ec "docker exec ${postgres} pg_dump --username=dipper --dbname=dipper --format=custom >${dump}"
ExecStart=/bin/bash -ec "docker exec -i ${postgres} pg_restore --list <${dump} >/dev/null"
ExecStart=/bin/bash -ec "runuser -u ${client} -- ${env} stack/client.sh bash stack/backup.sh --to ${folder} --database - <${dump}"
ExecStart=/bin/bash -ec "runuser -u ${client} -- /bin/bash -ec '${prune}'"
`;
};

const nightly = (about: string, time: string, { timezone }: Choices): string => `[Unit]
Description=${about}
[Timer]
OnCalendar=*-*-* ${time} ${timezone}
RandomizedDelaySec=10min
Persistent=true
[Install]
WantedBy=timers.target
`;

/**
 * Cloudflare's own program, with an account of its own that holds only this tunnel's token. It
 * reaches the web app itself, which has sign-in and refuses any other address.
 */
export const tunnelFiles = (client: string): readonly HostFile[] => [
  {
    path: `${UNITS}/${client}-tunnel.service`,
    text: `[Unit]
Description=Serve ${client}'s public address through Cloudflare Tunnel
After=network-online.target
Wants=network-online.target
[Service]
DynamicUser=yes
Environment=PATH=${PATH}
LoadCredentialEncrypted=${client}-tunnel
ExecStart=/usr/bin/env cloudflared tunnel --no-autoupdate run --token-file %d/${client}-tunnel
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
`,
    mode: 0o644,
  },
  {
    path: `${placesOf(client).userUnits}/${placesOf(client).webService}.d/tunnel.conf`,
    text: `[Service]
Environment=DIPPER_CLIENT_IP_HEADER=cf-connecting-ip
`,
    mode: 0o644,
    own: true,
  },
];

/** client:restart points this at the pinned release, so until then it starts nothing. */
const web = ({ client, offset }: Choices): string => `[Unit]
Description=${client}'s Dipper web app
[Service]
Environment=DIPPER_WEB_URL=http://127.0.0.1:${String(portsAt(offset).web)}
Environment=PATH=${PATH}
Environment=DOCKER_HOST=unix://${SANDBOX_SOCKET}
Environment=DIPPER_SANDBOX_RUNTIME=runsc
ExecStart=/usr/bin/false
Restart=on-failure
RestartSec=10
[Install]
WantedBy=default.target
`;

const SANDBOX = "dipper-sandbox";
export const SANDBOX_SERVICE = `${SANDBOX}-docker.service`;
export const SANDBOX_CONFIG = `/etc/${SANDBOX}/daemon.json`;

/**
 * A second Docker, for the code people write in Dipper: it runs everything under gVisor with no
 * network, and none of the machine's own containers are in it.
 */
const sandboxDocker = {
  hosts: [`unix://${SANDBOX_SOCKET}`],
  // Each client's account gets the socket by name, below. No group does.
  group: "root",
  "data-root": `/var/lib/${SANDBOX}-docker`,
  "exec-root": `/run/${SANDBOX}/exec`,
  pidfile: `/run/${SANDBOX}/docker.pid`,
  bridge: "none",
  iptables: false,
  ip6tables: false,
  "ip-forward": false,
  "ip-masq": false,
  "default-runtime": "runsc",
  runtimes: { runsc: { path: "/usr/bin/runsc" } },
  "log-driver": "none",
  "containerd-namespace": SANDBOX,
  "containerd-plugins-namespace": `${SANDBOX}-plugins`,
};

/**
 * With no bridge of its own, this Docker deletes docker0 as it starts, and the machine's Docker
 * can't build images without it. So it starts second, and puts docker0 back.
 */
const sandboxUnit = `[Unit]
Description=Docker for the code people write in Dipper (gVisor, no network)
After=network-online.target docker.service
Wants=network-online.target
[Service]
Type=notify
RuntimeDirectory=${SANDBOX}
ExecStart=/usr/bin/dockerd --config-file=${SANDBOX_CONFIG}
ExecStartPost=/bin/bash -ec "ip link show docker0 >/dev/null 2>&1 || ip link add name docker0 type bridge"
ExecStartPost=/bin/bash -ec "net=$$(docker network inspect bridge --format '{{with index .IPAM.Config 0}}{{.Gateway}}/{{.Subnet}}{{end}}'); ip addr replace $\${net%%%%/*}/$\${net##*/} dev docker0; ip link set docker0 up"
Restart=on-failure
Delegate=yes
KillMode=process
TasksMax=infinity
LimitNOFILE=infinity
[Install]
WantedBy=multi-user.target
`;

/** The files that make the sandbox's Docker, which every client on the machine shares. */
export const SANDBOX_FILES: readonly HostFile[] = [
  { path: SANDBOX_CONFIG, text: `${JSON.stringify(sandboxDocker, null, 2)}\n`, mode: 0o644 },
  { path: `${UNITS}/${SANDBOX_SERVICE}`, text: sandboxUnit, mode: 0o644 },
];

const sandboxAccess = (client: string): string => `[Service]
ExecStartPost=-/usr/bin/setfacl -m u:${client}:rw ${SANDBOX_SOCKET}
`;

const connectorsEnv = ({ client, offset, snowflake }: Choices): string => {
  const { settings, results, repo, secrets } = placesOf(client);
  const { dagster, docs } = portsAt(offset);
  return `SOURCE_SETTINGS_HOST_DIR=${settings}
SOURCE_SETTINGS_KEY_HOST_PATH=${secrets}/key.pem
FUNCTION_RESULTS_HOST_DIR=${results}
CLIENT_REPO_HOST_DIR=${repo}
SNOWFLAKE_ACCOUNT=${snowflake.account}
SNOWFLAKE_USER=${snowflake.user}
SNOWFLAKE_ROLE=${snowflake.role}
SNOWFLAKE_DATABASE=${snowflake.database}
SNOWFLAKE_WAREHOUSE=${snowflake.warehouse}
SNOWFLAKE_PRIVATE_KEY_HOST_PATH=${secrets}/warehouse.p8
DAGSTER_PORT=${String(dagster)}
DOCS_PORT=${String(docs)}
`;
};

/**
 * The files setup writes once the account exists, in order. `accounts` are the ones that may reach
 * the client's local ports.
 */
export function filesOf(
  choices: Choices,
  uid: number,
  accounts: readonly number[],
): readonly HostFile[] {
  const { client } = choices;
  const { firewall: rules, userUnits, webService, connectors } = placesOf(client);
  const unit = (name: string, text: string): HostFile => ({
    path: join(UNITS, name),
    text,
    mode: 0o644,
  });
  return [
    { path: rules, text: firewall(choices, accounts), mode: 0o600 },
    unit(`${client}-credentials.service`, credentials(client)),
    unit(`${client}-private.service`, privatePorts(client)),
    unit(`${client}-cube-config.service`, cubeSettings(client)),
    unit(`${client}-restart.service`, restart(client, uid)),
    unit(`${client}-backup.service`, backup(client)),
    unit(`${client}-backup.timer`, nightly(`Back up ${client} each night`, "01:30:00", choices)),
    unit(`${client}-update.service`, update(client, uid)),
    // After the backup, and in US Pacific time after the day's stable releases too.
    unit(`${client}-update.timer`, nightly(`Update ${client} each night`, "03:30:00", choices)),
    unit(`${SANDBOX_SERVICE}.d/${client}.conf`, sandboxAccess(client)),
    { path: join(userUnits, webService), text: web(choices), mode: 0o644, own: true },
    {
      path: join(connectors, "connectors.env"),
      text: connectorsEnv(choices),
      mode: 0o600,
      own: true,
    },
  ];
}

/** The client's .env, from the example its generator wrote. Its secrets stay out of the file. */
export function clientEnv(example: string, { client, offset, snowflake }: Choices): string {
  const { data, settings, results } = placesOf(client);
  const values: Readonly<Record<string, string | undefined>> = {
    DIPPER_DAGSTER_URL: `http://127.0.0.1:${String(portsAt(offset).dagster)}`,
    DIPPER_CONNECTORS_CONTRACT: `${data}/toolkit/current/contract.json`,
    DIPPER_SOURCE_SETTINGS_DIR: settings,
    DIPPER_FUNCTION_RESULTS_DIR: results,
    CUBEJS_DB_SNOWFLAKE_ACCOUNT: snowflake.account,
    CUBEJS_DB_SNOWFLAKE_WAREHOUSE: snowflake.warehouse,
    CUBEJS_DB_SNOWFLAKE_ROLE: snowflake.readerRole,
    CUBEJS_DB_NAME: snowflake.database,
    CUBEJS_DB_USER: snowflake.readerUser,
  };
  const lines = example.split("\n").flatMap((line) => {
    const name = /^([A-Z][A-Z0-9_]*)=/u.exec(line)?.[1];
    if (name === "CUBEJS_API_SECRET" || name === "SNOWFLAKE_PRIVATE_KEY_BASE64") {
      return [];
    }
    const value = name === undefined ? undefined : values[name];
    return [value === undefined ? line : `${name ?? ""}=${value}`];
  });
  return lines.join("\n");
}
