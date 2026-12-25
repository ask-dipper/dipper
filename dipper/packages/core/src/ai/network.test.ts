import { describe, expect, it } from "bun:test";
import { checkBaseUrl, parseBaseUrl } from "./base-url.ts";
import { addressKind, PUBLIC_ONLY } from "./network.ts";
import type { AiNetwork } from "../config.ts";

const LOCAL: AiNetwork = { privateHosts: [], local: true };
const allowing = (...privateHosts: string[]): AiNetwork => ({ privateHosts, local: false });

describe("addressKind", () => {
  it.each([
    "8.8.8.8",
    "172.15.255.255",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
    "2002:808:808::1",
  ])("%s is public", (address) => {
    expect(addressKind(address)).toBe("public");
  });

  it.each([
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "127.0.0.1",
    "127.255.255.254",
    "100.64.0.1",
    "198.18.0.1",
    "::1",
    "0:0:0:0:0:0:0:1",
    "fd12:3456::1",
    "fc00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::10.0.0.1",
    "::ffff:0:10.0.0.1",
    "64:ff9b::a00:1",
    "2002:a00:1::1",
  ])("%s is private", (address) => {
    expect(addressKind(address)).toBe("private");
  });

  it.each([
    "169.254.169.254",
    "0.0.0.0",
    "0.1.2.3",
    "224.0.0.1",
    "255.255.255.255",
    "192.0.0.192",
    "100.100.100.200",
    "168.63.129.16",
    "::",
    "fe80::1",
    "fe80::1%eth0",
    "febf::1",
    "ff02::1",
    "fd00:ec2::254",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe",
    "2002:a9fe:a9fe::1",
    "2001:0:808:808::1",
    "64:ff9b:1::a00:1",
    "fec0::1",
    "ai.acme.com",
    "",
  ])("%s is never reached", (address) => {
    expect(addressKind(address)).toBe("never");
  });
});

describe("parseBaseUrl", () => {
  it.each([
    ["https://ai.acme.com/v1", "https://ai.acme.com/v1"],
    ["  https://AI.acme.com/v1/// ", "https://ai.acme.com/v1"],
    ["https://ai.acme.com", "https://ai.acme.com"],
    ["https://ai.acme.com:443/", "https://ai.acme.com"],
    ["https://ai.acme.com:8443/v1", "https://ai.acme.com:8443/v1"],
  ])("keeps %p as %s", (text, kept) => {
    expect(parseBaseUrl(text)).toBe(kept);
  });

  it.each([
    "",
    "ai.acme.com/v1",
    "ftp://ai.acme.com",
    "file:///etc/passwd",
    "https://sam:secret@ai.acme.com",
    "https://sam@ai.acme.com",
    "https://ai.acme.com/v1?key=1",
    "https://ai.acme.com/v1?",
    "https://ai.acme.com/v1#top",
  ])("refuses %p", (text) => {
    expect(() => parseBaseUrl(text)).toThrow(expect.objectContaining({ code: "invalid_input" }));
  });
});

describe("checkBaseUrl", () => {
  it.each([
    "http://ai.acme.com/v1",
    "https://localhost:11434",
    "https://ollama.localhost",
    "https://127.0.0.1/v1",
    "https://2130706433/v1",
    "https://0x7f.1/v1",
    "https://10.0.0.8/v1",
    "https://[::1]/v1",
    "https://[::ffff:10.0.0.8]/v1",
    "https://169.254.169.254/latest",
    "https://[fd00:ec2::254]/latest",
  ])("refuses %s where only the public internet is allowed", (url) => {
    expect(() => checkBaseUrl(url, PUBLIC_ONLY)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });

  it("names the setting that would allow a private host", () => {
    expect(() => checkBaseUrl("https://10.0.0.8/v1", PUBLIC_ONLY)).toThrow(
      "DIPPER_AI_PRIVATE_HOSTS",
    );
  });

  it.each([
    ["http://ollama.internal:11434/v1", "ollama.internal"],
    ["http://ollama.internal./v1", "Ollama.Internal"],
    ["http://10.0.0.8/v1", "10.0.0.8"],
    ["http://[fd12::8]/v1", "fd12:0::8"],
    ["https://localhost", "localhost"],
  ])("takes %s once the host is allowed", (url, host) => {
    expect(checkBaseUrl(url, allowing(host))).toBe(url);
  });

  it("allows only the host that was named", () => {
    const network = allowing("ollama.internal");
    expect(() => checkBaseUrl("http://evil.ollama.internal", network)).toThrow("https");
    expect(() => checkBaseUrl("https://10.0.0.8", network)).toThrow("private network");
  });

  it("takes this machine and its network in local development, and nothing public over http", () => {
    expect(checkBaseUrl("http://localhost:11434/v1", LOCAL)).toBe("http://localhost:11434/v1");
    expect(checkBaseUrl("http://192.168.1.5/v1", LOCAL)).toBe("http://192.168.1.5/v1");
    expect(() => checkBaseUrl("http://8.8.8.8/v1", LOCAL)).toThrow("https");
  });

  it.each(["169.254.169.254", "[fe80::1]", "[fd00:ec2::254]", "0.0.0.0"])(
    "never takes %s, even when it is named or in local development",
    (host) => {
      expect(() => checkBaseUrl(`http://${host}/`, LOCAL)).toThrow("never sends");
      expect(() => checkBaseUrl(`http://${host}/`, allowing(host))).toThrow("never sends");
    },
  );
});
