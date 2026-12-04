import dns from "node:dns/promises";
import net from "node:net";
import { Agent, request } from "undici";

export class SsrfError extends Error {
  code = "ssrf_blocked";
  constructor(message: string) {
    super(message);
    this.name = "SsrfError";
  }
}

/**
 * A DNS failure is a failure of the monitored target, not an SSRF block or an
 * engine failure. Keeping a distinct error/code lets the state machine count it.
 */
export class DnsResolutionError extends Error {
  code: string;
  constructor(message: string, code = "ENOTFOUND") {
    super(message);
    this.name = "DnsResolutionError";
    this.code = code;
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
]);

const PRIVATE_V4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const;

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inV4Range(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

export function isBlockedIp(address: string): boolean {
  if (net.isIPv4(address)) {
    return PRIVATE_V4.some(([base, bits]) => inV4Range(address, base, bits));
  }
  if (net.isIPv6(address)) {
    const ip = address.toLowerCase().split("%")[0]!;
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(ip)) return true;
    if (ip.startsWith("ff")) return true;
    if (ip.startsWith("2001:db8")) return true;
    if (ip.startsWith("2002")) return true;
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice("::ffff:".length);
      if (net.isIPv4(mapped)) return isBlockedIp(mapped);
    }
    return false;
  }
  return true;
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "");
}

export function assertHostnameSyntax(hostname: string): void {
  const host = normalizeHostname(hostname);
  if (!host || host.length > 253) throw new SsrfError("Target hostname is invalid");
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new SsrfError("Local and internal hostnames cannot be monitored from a public worker");
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new SsrfError("Private, loopback, link-local and reserved IP addresses are blocked");
    return;
  }
  if (
    !/^[a-z0-9._-]+$/.test(host) ||
    host.includes("..") ||
    host.startsWith(".") ||
    host.startsWith("-") ||
    host.endsWith(".")
  ) {
    throw new SsrfError("Target hostname is invalid");
  }
}

export type ResolvedTarget = {
  hostname: string;
  addresses: Array<{ address: string; family: number }>;
};

/**
 * Resolve a hostname and reject every non-public address. The returned addresses
 * are the only ones the HTTP dispatcher will connect to.
 */
export async function resolveAndValidateHost(hostname: string, allowPrivate = false): Promise<ResolvedTarget> {
  assertHostnameSyntax(hostname);
  if (net.isIP(hostname)) {
    const family = net.isIPv6(hostname) ? 6 : 4;
    return { hostname, addresses: [{ address: hostname, family }] };
  }
  let results: Array<{ address: string; family: number }> | null = null;
  let lastError: NodeJS.ErrnoException | null = null;
  // A single NXDOMAIN is meaningful, but a transient resolver failure is not.
  // Retry briefly before deciding that the target itself has no DNS record.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      results = await dns.lookup(hostname, { all: true, verbatim: true });
      break;
    } catch (error) {
      lastError = error as NodeJS.ErrnoException;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  if (!results) {
    throw new DnsResolutionError(
      "DNS resolution failed for the monitoring target",
      lastError?.code ?? "ENOTFOUND",
    );
  }
  if (results.length === 0) throw new SsrfError("DNS resolution returned no addresses");
  if (!allowPrivate) {
    const blocked = results.find((r) => isBlockedIp(r.address));
    if (blocked) {
      throw new SsrfError("Target resolves to a private or reserved IP address");
    }
  }
  return { hostname, addresses: results };
}

export async function assertSafeUrl(rawUrl: string, allowPrivate = false): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfError("Invalid target URL");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new SsrfError("Only HTTP and HTTPS are supported");
  if (url.username || url.password) throw new SsrfError("Credentials must not be embedded in the URL");
  if (url.port && (Number(url.port) < 1 || Number(url.port) > 65535)) throw new SsrfError("Invalid port");
  await resolveAndValidateHost(url.hostname, allowPrivate);
  return url;
}

function lookupForDispatcher(hostname: string, allowPrivate: boolean) {
  // Undici calls this at connection time, after our pre-flight check. Validating
  // again here closes the DNS-rebinding window between resolution and connect.
  return (
    host: string,
    options: { all?: boolean },
    callback: (err: NodeJS.ErrnoException | null, address?: unknown, family?: number) => void,
  ) => {
    resolveAndValidateHost(host, allowPrivate)
      .then((resolved) => {
        const first = resolved.addresses[0]!;
        if (options?.all) {
          callback(null, resolved.addresses);
        } else {
          callback(null, first.address, first.family);
        }
      })
      .catch((error: Error) => {
        const code = (error as NodeJS.ErrnoException).code ?? "ENOTFOUND";
        const err = Object.assign(new Error(error.message), { code }) as NodeJS.ErrnoException;
        callback(err);
      });
  };
}

export type SafeHttpResult = {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  bodyTruncated: boolean;
  finalUrl: string;
  responseTimeMs: number;
  redirects: number;
};

export type SafeHttpOptions = {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  allowPrivate?: boolean;
  verifyTls?: boolean;
  maxBytes?: number;
  maxRedirects?: number;
};

const FORBIDDEN_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "expect",
]);

function cleanHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const result: Record<string, string> = {
    "user-agent": "PulseWatch/1.0 (+https://github.com/pulsewatch)",
    accept: "*/*",
    "accept-encoding": "identity",
  };
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (FORBIDDEN_REQUEST_HEADERS.has(key.toLowerCase())) continue;
    if (/\r|\n/.test(value) || /\r|\n/.test(key)) continue;
    result[key.toLowerCase()] = value;
  }
  return result;
}

/**
 * SSRF-safe HTTP client. Redirects are followed manually, every hop is
 * re-resolved and validated, and the connection is pinned to a validated IP.
 */
export async function safeHttpRequest(options: SafeHttpOptions): Promise<SafeHttpResult> {
  const allowPrivate = Boolean(options.allowPrivate);
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBytes = options.maxBytes ?? 512 * 1024;
  let currentUrl = await assertSafeUrl(options.url, allowPrivate);
  const started = performance.now();
  let redirects = 0;

  for (;;) {
    const agent = new Agent({
      connect: {
        // The cast is required because undici's lookup type is narrower than Node's.
        lookup: lookupForDispatcher(currentUrl.hostname, allowPrivate) as never,
        timeout: Math.max(1000, options.timeoutMs),
        rejectUnauthorized: options.verifyTls !== false,
      },
      bodyTimeout: options.timeoutMs,
      headersTimeout: options.timeoutMs,
    });

    try {
      const response = await request(currentUrl, {
        method: options.method as "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS",
        headers: cleanHeaders(options.headers),
        body: options.body,
        dispatcher: agent,
        signal: AbortSignal.timeout(options.timeoutMs),
      });

      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        const location = response.headers.location;
        await response.body.dump();
        if (!location || redirects >= maxRedirects) {
          throw new SsrfError("Too many redirects or a redirect without a Location header");
        }
        redirects += 1;
        currentUrl = await assertSafeUrl(new URL(String(location), currentUrl).toString(), allowPrivate);
        continue;
      }

      let body = "";
      let bodyTruncated = false;
      if (options.method !== "HEAD") {
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of response.body) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (total + buf.length > maxBytes) {
            chunks.push(buf.subarray(0, Math.max(0, maxBytes - total)));
            bodyTruncated = true;
            break;
          }
          chunks.push(buf);
          total += buf.length;
        }
        body = Buffer.concat(chunks).toString("utf8");
      } else {
        await response.body.dump();
      }

      return {
        statusCode: response.statusCode,
        headers: response.headers,
        body,
        bodyTruncated,
        finalUrl: currentUrl.toString(),
        responseTimeMs: Math.round(performance.now() - started),
        redirects,
      };
    } finally {
      await agent.close().catch(() => undefined);
    }
  }
}
