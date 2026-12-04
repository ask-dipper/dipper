// Made-up Acme people, groups, and scopes, as access.list returns them, for tests and stories.
import type { AccessList, PersonInfo } from "@dipper/core/browser";

export const SAM: PersonInfo = {
  email: "sam@acme.com",
  role: "viewer",
  admin: false,
  support: false,
  groups: ["marketing"],
  scopes: [],
  groupScopes: [],
  signedIn: false,
};

export const ACCESS: AccessList = {
  invites: true,
  people: [
    {
      email: "maya@acme.com",
      role: "editor",
      admin: true,
      support: false,
      groups: ["finance"],
      scopes: ["pii"],
      groupScopes: ["profitability"],
    },
    SAM,
    {
      email: "support@dipper.dev",
      role: "developer",
      admin: false,
      support: true,
      groups: [],
      scopes: [],
      groupScopes: [],
    },
  ],
  groups: [
    {
      name: "finance",
      description: "Margins",
      builtIn: false,
      people: ["maya@acme.com"],
      scopes: ["profitability"],
    },
    { name: "marketing", description: "Ads", builtIn: false, people: ["sam@acme.com"], scopes: [] },
  ],
  scopes: [
    {
      name: "pii",
      description: "Customer names and emails",
      builtIn: true,
      people: ["maya@acme.com"],
      groups: [],
    },
    { name: "lake", builtIn: true, people: [], groups: [] },
    {
      name: "profitability",
      description: "COGS and margin",
      builtIn: false,
      people: [],
      groups: ["finance"],
    },
  ],
};
