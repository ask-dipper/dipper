// What reviewing a custom app and its errors say, at each level (concept/custom-apps.md).
import { wording } from "@dipper/wording";

const NEW_ACCESS = "It asks for new access";
const NEW_ACCESS_TECHNICAL = "New permissions requested";

export const CUSTOM_APP = wording({
  checks: { text: { plain: "Dipper’s checks", technical: "Automated checks" } },
  capabilities: { text: { plain: "What it can use", technical: "Declared capabilities" } },
  capabilityChanges: {
    text: { plain: "Changes to what it can use", technical: "Capability changes" },
  },
  newAccess: {
    critical: true,
    text: {
      plain: NEW_ACCESS,
      data: NEW_ACCESS,
      technical: NEW_ACCESS_TECHNICAL,
      engineer: NEW_ACCESS_TECHNICAL,
    },
  },
  noCapabilities: {
    text: {
      plain: "No company data, saved lists, custom code, or changes in Dipper.",
      technical: "No extra data, storage, Python, or action grants.",
    },
  },
  datasets: { text: { plain: "Company data", data: "Datasets" } },
  queries: { text: { plain: "Questions it can ask", data: "Queries" } },
  tables: { text: { plain: "Lists it saves", data: "Tables" } },
  functions: { text: { plain: "Custom code", technical: "Python" } },
  actions: { text: { plain: "Changes in Dipper", technical: "Actions" } },
  preferences: { text: { plain: "Your settings", technical: "Preferences" } },
  preferencesAdded: {
    text: { plain: "+ remembers each person’s settings", technical: "+ personal preferences" },
  },
  preferencesRemoved: {
    text: { plain: "- remembers each person’s settings", technical: "- personal preferences" },
  },
  migrations: { text: { plain: "Changes to what it saves", technical: "Table migrations" } },
  files: { text: { plain: "Changed files", technical: "Package files" } },
  // An app or a component whose code fails.
  appBuild: {
    text: { plain: "This app couldn’t be put together", technical: "This app didn’t build" },
  },
  componentBuild: {
    text: {
      plain: "This part couldn’t be put together.",
      technical: "This component didn’t build.",
    },
  },
  componentRuntime: {
    text: {
      plain: "This part ran into a problem.",
      technical: "This component ran into a problem.",
    },
  },
  errorDetails: { text: { plain: "The error, for a developer" } },
});
