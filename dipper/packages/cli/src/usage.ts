// The lines every `dipper --help` starts with, kept apart so the installed client has them without
// the command registry.
export const USAGE = `Usage:
  dipper login <address> [--read-only] [--name <name>]
  dipper <command> [<JSON> | --input-file <path|->] [--out <path|->] [--json] [--wait]
  dipper --as <email> <command> ...      on the machine that runs the stack
  dipper help [<namespace> | <command> | --all]
  dipper <command> --help
  dipper hosts [list | use <address or name>]
  dipper status
  dipper logout [<address or name>]
  dipper mcp.call <JSON> [--confirm]    confirm one outside tool call set to Ask first
  dipper mcp
  dipper mcp --as <email> [--profile analyst|developer] [--read-only]
  dipper validate
  dipper feedback-review [--days <days>]
  dipper --version

Where a command runs:
  Signed in with dipper login, commands go to that Dipper, as you. --host <address or name> or
  DIPPER_HOST_URL picks another, and DIPPER_TOKEN sends a personal token, which only reads.
  With --as <email>, commands go to this machine's own stack: through its web server when one runs,
  and otherwise in this process. --local always uses this process.`;
