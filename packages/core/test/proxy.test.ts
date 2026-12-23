import { describe, expect, it } from "vitest";
import https from "node:https";
import { applyProxy, resolveProxyConfig } from "../src/proxy.js";

describe("proxy support", () => {
  it("resolves explicit and environment proxy settings", () => {
    expect(resolveProxyConfig("http://proxy:8080", {})).toEqual({
      http: "http://proxy:8080",
      https: "http://proxy:8080",
      noProxy: [],
    });
    expect(
      resolveProxyConfig(undefined, {
        HTTPS_PROXY: "http://env-proxy:8443",
        NO_PROXY: "localhost, .internal.example",
      }),
    ).toEqual({
      http: undefined,
      https: "http://env-proxy:8443",
      noProxy: ["localhost", ".internal.example"],
    });
    expect(resolveProxyConfig(undefined, {})).toBeUndefined();
  });

  it("installs and restores fetch and https agent globals", () => {
    const originalFetch = globalThis.fetch;
    const originalAgent = https.globalAgent;
    const handle = applyProxy({ https: "http://127.0.0.1:18080", noProxy: [] });
    expect(globalThis.fetch).not.toBe(originalFetch);
    expect(https.globalAgent).not.toBe(originalAgent);
    handle.dispose();
    expect(globalThis.fetch).toBe(originalFetch);
    expect(https.globalAgent).toBe(originalAgent);
  });

  it("rejects non-http proxy protocols", () => {
    expect(() => applyProxy({ https: "socks5://127.0.0.1:1080", noProxy: [] })).toThrow(/仅支持 http\/https/);
  });
});
