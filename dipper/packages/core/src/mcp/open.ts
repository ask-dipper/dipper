// Opens the MCP servers' live side for a process that serves people (concept/mcp-servers.md).
import { pickerIsOn, serverAddresses, type Config } from "../config.ts";
import { mcpAddresses } from "./oauth.ts";
import { proxyFetch } from "./proxy-fetch.ts";
import { mcpRecords } from "./records.ts";
import { sealWith } from "./seal.ts";
import { liveMcpServers, type McpServers } from "./service.ts";
import { memoryMcpVault, type McpVault } from "./vault.ts";

/**
 * The process keeps one, since a sign-in starts in one request and ends in another. Under the
 * picker anyone on this machine can act as anyone, so sign-ins then last only as long as the
 * process and never mix with those people made themselves.
 */
export function openMcpServers(config: Config, vault: McpVault): McpServers {
  const [origin] = serverAddresses(config);
  const { outboundProxyUrl } = config;
  return liveMcpServers({
    records: mcpRecords(
      pickerIsOn(config) ? memoryMcpVault() : vault,
      sealWith(config.auth?.secret),
    ),
    fetch: outboundProxyUrl === undefined ? undefined : proxyFetch(outboundProxyUrl),
    addresses: origin === undefined ? undefined : mcpAddresses(origin),
    signInClientId: config.auth?.google?.clientId,
  });
}
