import http from "node:http";
import https from "node:https";
import { HttpsProxyAgent } from "https-proxy-agent";
import { ProxyAgent, fetch as undiciFetch, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from "undici";

export interface ProxyConfig {
  /** Proxy URL for plain HTTP requests. */
  http?: string;
  /** Proxy URL for HTTPS requests (also used for WebSocket). */
  https?: string;
  /** Fallback proxy URL when protocol-specific values are not set. */
  all?: string;
  /** Comma-separated list or array of hosts that bypass the proxy. */
  noProxy?: string | string[];
}

export type ProxySetting = string | ProxyConfig;

export interface ResolvedProxyConfig {
  http?: string;
  https?: string;
  noProxy: string[];
}

export interface ProxyHandle {
  config: ResolvedProxyConfig;
  dispose(): void;
}

function envValue(env: NodeJS.ProcessEnv, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function resolveProxyConfig(
  setting?: ProxySetting,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedProxyConfig | undefined {
  let httpProxy: string | undefined;
  let httpsProxy: string | undefined;
  let allProxy: string | undefined;
  let noProxyRaw: string | string[] | undefined;

  if (typeof setting === "string") {
    const value = setting.trim();
    if (value) {
      allProxy = value;
      httpsProxy = value;
      httpProxy = value;
    }
  } else if (setting) {
    httpProxy = setting.http?.trim() || undefined;
    httpsProxy = setting.https?.trim() || undefined;
    allProxy = setting.all?.trim() || undefined;
    noProxyRaw = setting.noProxy;
  }

  httpProxy ??= envValue(env, ["HTTP_PROXY", "http_proxy"]);
  httpsProxy ??= envValue(env, ["HTTPS_PROXY", "https_proxy"]);
  allProxy ??= envValue(env, ["ALL_PROXY", "all_proxy"]);
  httpsProxy ??= allProxy;
  httpProxy ??= allProxy;
  noProxyRaw ??= envValue(env, ["NO_PROXY", "no_proxy"]);

  if (!httpProxy && !httpsProxy) return undefined;
  const noProxy = (Array.isArray(noProxyRaw) ? noProxyRaw : String(noProxyRaw ?? "").split(","))
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return { http: httpProxy, https: httpsProxy, noProxy };
}

function hostMatchesNoProxy(hostname: string, port: string | undefined, noProxy: string[]): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const hostPort = port ? `${host}:${port}` : host;
  for (const rawEntry of noProxy) {
    const entry = rawEntry.startsWith("*.") ? rawEntry.slice(1) : rawEntry;
    if (entry === "*") return true;
    if (entry === host || entry === hostPort) return true;
    if (entry.startsWith(".")) {
      if (host.endsWith(entry) || host === entry.slice(1)) return true;
    } else if (host.endsWith(`.${entry}`)) {
      return true;
    }
    if (!entry.includes(":") && entry.includes(".") && host.endsWith(entry)) return true;
  }
  return false;
}

function validateProxyUrl(value: string | undefined, kind: string): string | undefined {
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`代理地址无效（${kind}）：${value}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`代理协议仅支持 http/https（${kind}）：${value}`);
  }
  return url.toString();
}

/**
 * Install process-wide proxy support for HTTP (`fetch`) and WebSocket (`ws`).
 *
 * The official SDK currently has no proxy option: its REST client calls the
 * global fetch and GatewayConnection constructs `ws` without an agent. This
 * compatibility layer wraps fetch with undici's ProxyAgent and swaps
 * `https.globalAgent` for HttpsProxyAgent. Call the returned dispose function
 * to restore the previous globals.
 */
export function applyProxy(config: ResolvedProxyConfig): ProxyHandle {
  const httpProxy = validateProxyUrl(config.http, "http");
  const httpsProxy = validateProxyUrl(config.https, "https");
  const previousFetch = globalThis.fetch;
  const previousDispatcher = getGlobalDispatcher();
  const previousHttpsAgent = https.globalAgent;
  const previousHttpAgent = http.globalAgent;
  let disposed = false;

  const httpsAgent = httpsProxy ?? httpProxy;
  const proxyAgent = new ProxyAgent({
    uri: httpsAgent!,
  });

  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return previousFetch(input, init);
    }
    if (hostMatchesNoProxy(url.hostname, url.port || undefined, config.noProxy)) {
      return previousFetch(input, init);
    }
    const proxiedInit = init
      ? ({ ...init, dispatcher: proxyAgent } as unknown as RequestInit)
      : ({ dispatcher: proxyAgent } as unknown as RequestInit);
    return undiciFetch(input as never, proxiedInit as never) as unknown as ReturnType<typeof fetch>;
  }) as typeof fetch;

  try {
    setGlobalDispatcher(proxyAgent);
  } catch {
    // Older/custom dispatchers may be read-only; the fetch wrapper still works.
  }

  if (httpsAgent) {
    try {
      https.globalAgent = new HttpsProxyAgent(httpsAgent);
    } catch {
      // Keep the previous agent if the proxy URL cannot be used for WebSocket.
    }
  }

  return {
    config,
    dispose() {
      if (disposed) return;
      disposed = true;
      globalThis.fetch = previousFetch;
      try {
        setGlobalDispatcher(previousDispatcher as Dispatcher);
      } catch {
        // Best-effort restore.
      }
      https.globalAgent = previousHttpsAgent;
      http.globalAgent = previousHttpAgent;
      void proxyAgent.close().catch(() => undefined);
    },
  };
}
