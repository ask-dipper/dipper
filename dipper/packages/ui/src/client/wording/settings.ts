// What the settings pages say, at each level.
import { wording } from "@dipper/wording";

const OUTSIDE_LIMIT =
  "Anyone who can run a saved custom calculation can read with this key, and nobody sees it. Dipper refuses any change.";
const OUTSIDE_LIMIT_TECHNICAL =
  "Anyone who can run a function can read with it, and nobody sees it. Dipper refuses any change.";
const CHANGES_LIMIT =
  "Only developers, admins, and people an admin names in chat can use it to change things. Nobody sees it.";
const CHANGES_LIMIT_TECHNICAL =
  "Only developers and admins can run a function that uses it, and people an admin names in chat. Nobody sees it.";

const SCOPE_GONE =
  "Dipper takes {name} out everywhere it can. If some data’s rules still need it, Dipper says what to change first.";
const SCOPE_GONE_TECHNICAL =
  "Dipper takes {name} out of access.yaml, in one commit. If a cube’s access policy names it, Dipper says which file to change first.";
const GROUP_GONE =
  "An app or hub shared only with {name} then shows just to its owner and admins. Dipper takes the group out everywhere.";
const GROUP_GONE_TECHNICAL =
  "An app or hub shared only with {name} then shows just to its owner and admins. Dipper takes the group out of every file that names it, in one commit.";

const TOKEN =
  "A token is a secret key that lets another program, such as Claude Code, read Dipper as you. It can’t change anything. Anyone who has it can read what you can, so keep it secret.";
const TOKEN_TECHNICAL =
  "A token lets a script, or an MCP client such as Claude Code, read Dipper as you. It can’t change anything. Anyone who has it can read what you can, so keep it secret.";

const POST_READS =
  "Some services take a search as a POST request. Dipper refuses a POST anywhere else.";
const POST_CHANGES =
  "Some services take a search as a POST request. A POST anywhere else counts as a change.";

export const SETTINGS = wording({
  // Groups and scopes.
  renameGroup: {
    text: {
      plain:
        "Everyone in it stays in it, and what it opens stays open. Dipper changes the name everywhere it’s used.",
      technical:
        "Dipper changes the name in every file that names it, in one commit: access.yaml, apps and hubs shared with it, events, skills, and the Cube model’s access policies.",
    },
  },
  renameScope: {
    text: {
      plain:
        "Everyone who holds it keeps it under the new name. Dipper changes the name everywhere it’s used.",
      technical:
        "Everyone who holds it keeps it under the new name. Dipper changes the name in access.yaml and in the Cube model’s access policies, in one commit.",
    },
  },
  removeScope: {
    vars: { name: "string" },
    critical: true,
    text: {
      plain: SCOPE_GONE,
      data: SCOPE_GONE,
      technical: SCOPE_GONE_TECHNICAL,
      engineer: SCOPE_GONE_TECHNICAL,
    },
  },
  removeGroup: {
    vars: { name: "string" },
    critical: true,
    text: {
      plain: GROUP_GONE,
      data: GROUP_GONE,
      technical: GROUP_GONE_TECHNICAL,
      engineer: GROUP_GONE_TECHNICAL,
    },
  },
  // Tokens.
  tokenAbout: {
    critical: true,
    text: { plain: TOKEN, data: TOKEN, technical: TOKEN_TECHNICAL, engineer: TOKEN_TECHNICAL },
  },
  allTokensAbout: {
    text: {
      plain:
        "The secret keys people made to read Dipper from other programs. Revoke any that shouldn’t read it anymore.",
      technical: "Every person’s API tokens. Revoke any that shouldn’t read Dipper anymore.",
    },
  },
  // MCP servers.
  noServers: {
    text: {
      plain:
        "No outside services are connected yet. Add one your team uses, and the chat can look things up there.",
      technical:
        "There are no MCP servers yet. Add one for a service your team uses, and the chat can look things up there.",
    },
  },
  noServersToSignIn: {
    text: {
      plain: "No outside services are connected yet. A developer or an admin can add one.",
      technical: "The workspace has no MCP servers yet. A developer or an admin can add one.",
    },
  },
  unreachable: {
    text: {
      plain:
        "Dipper can’t reach outside services from here yet. Whoever runs Dipper for you can turn that on. What you set here is kept until then.",
      technical:
        "Dipper can’t reach MCP servers here, because this stack has no outbound proxy, the only way out to them. Whoever runs the stack can add one. What you set here is kept until then.",
    },
  },
  addServer: { text: { plain: "Connect an outside service", technical: "Add an MCP server" } },
  bearer: {
    text: {
      plain: "Leave it empty unless the service’s instructions name one.",
      technical: "Leave it empty to send the key as a bearer token, which most servers want.",
    },
  },
  askScopes: {
    text: { plain: "What to ask access to (optional)", technical: "Scopes (optional)" },
  },
  // Keys.
  loadsAbout: {
    text: {
      plain: "Keeps your copy of a tool’s data up to date.",
      technical: "Keeps a tool’s tables in your warehouse up to date.",
    },
  },
  readsAbout: {
    text: {
      plain:
        "Lets Dipper’s custom calculations look something up in a tool. Dipper refuses any change.",
      technical: "Lets functions look something up in a tool. Dipper refuses any change.",
    },
  },
  changesAbout: {
    text: {
      plain: "Lets Dipper change something in a tool, such as pausing an ad.",
      technical: "Lets functions change something in a tool, such as pausing an ad.",
    },
  },
  readKeyAbout: {
    critical: true,
    text: {
      plain: OUTSIDE_LIMIT,
      data: OUTSIDE_LIMIT,
      technical: OUTSIDE_LIMIT_TECHNICAL,
      engineer: OUTSIDE_LIMIT_TECHNICAL,
    },
  },
  changeKeyAbout: {
    critical: true,
    text: {
      plain: CHANGES_LIMIT,
      data: CHANGES_LIMIT,
      technical: CHANGES_LIMIT_TECHNICAL,
      engineer: CHANGES_LIMIT_TECHNICAL,
    },
  },
  keyId: {
    vars: { id: "string" },
    text: { plain: "Dipper calls it {id}.", technical: "A function calls it {id}." },
  },
  postReads: {
    critical: true,
    text: {
      plain: POST_READS,
      data: POST_READS,
      technical: "Some APIs take a search as a POST. Dipper refuses a POST to any other path.",
      engineer: "Some APIs take a search as a POST. Dipper refuses a POST to any other path.",
    },
  },
  postChanges: {
    critical: true,
    text: {
      plain: POST_CHANGES,
      data: POST_CHANGES,
      technical: "Some APIs take a search as a POST. A POST to any other path counts as a change.",
      engineer: "Some APIs take a search as a POST. A POST to any other path counts as a change.",
    },
  },
  keyUnused: { text: { plain: "Not used yet", technical: "No function uses it yet" } },
  keyUsers: {
    vars: { count: "string" },
    text: { plain: "Used in {count} places", technical: "Used by {count} functions" },
  },
  buildConnector: {
    text: {
      plain:
        "Build a custom connector. Ask me which tool it’s for, what data I need, and for a link to its instructions for developers.",
      technical:
        "Build a custom connector. Ask me which tool it’s for, what data I need, and for a link to its API documentation.",
    },
  },
  buildConnectorFor: {
    vars: { tool: "string" },
    text: {
      plain:
        "Build a custom connector for {tool}. Ask me what data I need and for a link to its instructions for developers.",
      technical:
        "Build a custom connector for {tool}. Ask me what data I need and for a link to its API documentation.",
    },
  },
  renameConnection: {
    vars: { source: "string", connection: "string" },
    text: {
      plain:
        "Everyone sees the name wherever this {source} connection shows up. Dipper may still call it {connection} in some places.",
      technical:
        "Everyone sees the name with this {source} connection’s loads and key. Commands and your warehouse still use {connection}.",
    },
  },
  ownPipe: { text: { plain: "Built for your company", technical: "Your own pipe" } },
  // Entering a key.
  pasteKey: {
    text: {
      plain: " Paste the key, or choose the key file the service gave you.",
      technical: " Paste the key or select a JSON file from this device.",
    },
  },
  chooseKeyFile: {
    vars: { label: "string" },
    text: { plain: "Choose the key file for {label}", technical: "Choose JSON file for {label}" },
  },
  keyFileTooBig: {
    text: {
      plain: "That file is too big to be a key. Choose the key file the service gave you.",
      technical: "Choose a JSON file no larger than 48 KiB.",
    },
  },
  keyFileWrong: {
    text: {
      plain: "That isn’t a key file. Choose the one the service gave you.",
      technical: "Choose a file containing a JSON object.",
    },
  },
});
