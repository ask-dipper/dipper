// Opens the MCP servers' live side for a process that serves people (concept/mcp-servers.md).
import { serverAddresses, type Config } from "../config.ts";
import { mcpAddresses } from "./oauth.ts";
import { proxyFetch } from "../web/proxy-fetch.ts";
import { mcpRecords } from "./records.ts";
import { openKeychain } from "../keychain/open.ts";
import { liveMcpServers, type McpServers } from "./service.ts";
import type { Keychain } from "../keychain/store.ts";

/**
 * The process keeps one, since a sign-in starts in one request and ends in another.
 */
export function openMcpServers(config: Config, stored: Keychain): McpServers {
  const [origin] = serverAddresses(config);
  const { outboundProxyUrl } = config;
  const { keychain, seal } = openKeychain(config, stored);
  return liveMcpServers({
    records: mcpRecords(keychain, seal),
    fetch: outboundProxyUrl === undefined ? undefined : proxyFetch(outboundProxyUrl),
    addresses: origin === undefined ? undefined : mcpAddresses(origin),
    signInClientId: config.auth?.google?.clientId,
  });
}
