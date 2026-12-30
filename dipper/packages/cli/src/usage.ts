/** A command with its input, quoted so a shell takes it as it is. */
export const commandLine = (invocation: string, input: unknown): string =>
  `${invocation} '${JSON.stringify(input).replaceAll("'", "'\\''")}'`;

export const ASK =
  "ask: Send Dipper a message, wait for the reply, and print it. When Dipper asks something first, such as whether it may make a change, it prints the command for each answer. --conversation goes on with an earlier chat, --attach adds a PNG, JPEG, GIF, WebP, or CSV file, and --json prints the reply as JSON. It needs the running web server, with an AI model set.";

// The lines every `dipper --help` starts with, kept apart so the installed client has them without
// the command registry.
export const USAGE = `Usage:
  dipper ask "<text>" [--conversation <id>] [--attach <path>]... [--json]
  dipper login <address> [--read-only] [--name <name>]
  dipper <command> [<JSON> | --input-file <path|->] [--out <path|->] [--json] [--wait]
  dipper context.search -inE 'drop|launch'   grep the company documents you can read
  dipper --as <email> <command> ...      on the machine that runs the stack
  dipper help [<namespace> | <command> | --all]
  dipper help <command> --op <op> [--all]     one op of a command that takes a list of them
  dipper help app.edit --component <kind> [--field <field>]     one kind of chart or card
  dipper <command> --help
  dipper hosts [list | use <address or name>]
  dipper status
  dipper logout [<address or name>]
  dipper mcp.call <JSON> [--confirm]    confirm one outside tool call set to Ask first
  dipper mcp
  dipper mcp --as <email> [--profile analyst|developer] [--read-only]
  dipper host <verb> [...]              in a checkout on the stack machine
  dipper validate
  dipper feedback-review [--days <days>]
  dipper --version

Where a command runs:
  Signed in with dipper login, commands go to that Dipper, as you. --host <address or name> or
  DIPPER_HOST_URL picks another, and DIPPER_TOKEN sends a personal token, which only reads.
  With --as <email>, commands go to this machine's own stack: through its web server when one runs,
  and otherwise in this process. --local always uses this process.`;
