import net from "node:net";
import tls from "node:tls";
import dns from "node:dns/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Monitor } from "@/db/schema";
import { errorTypeEnum } from "@/db/schema";
import { decryptJson } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { DnsResolutionError, safeHttpRequest, SsrfError, resolveAndValidateHost } from "@/lib/ssrf";
import type { ActiveMaintenance } from "@/lib/maintenance";

const execFileAsync = promisify(execFile);

export type ErrorType = (typeof errorTypeEnum.enumValues)[number];

export type CheckOutcome = {
  status: "up" | "down" | "degraded" | "unknown";
  responseTimeMs: number | null;
  httpStatusCode: number | null;
  errorType: ErrorType | null;
  errorMessage: string | null;
  isEngineError: boolean;
  metadata: Record<string, unknown>;
  sslExpiresAt?: Date | null;
  domainExpiresAt?: Date | null;
};

type RequestAuth =
  | { type: "none" }
  | { type: "basic"; username: string; password: string }
  | { type: "bearer"; token: string };

function configNumber(monitor: Monitor, key: string, fallback: number): number {
  const value = Number(monitor.config?.[key]);
  return Number.isFinite(value) ? value : fallback;
}

function configString(monitor: Monitor, key: string, fallback = ""): string {
  const value = monitor.config?.[key];
  return typeof value === "string" ? value : fallback;
}

function requestHeaders(monitor: Monitor): Record<string, string> {
  if (!monitor.requestHeaders) return {};
  try {
    return decryptJson<Record<string, string>>(monitor.requestHeaders);
  } catch (error) {
    throw new Error(`Stored request headers could not be decrypted: ${(error as Error).message}`);
  }
}

function requestAuth(monitor: Monitor): RequestAuth {
  if (monitor.authType === "none" || !monitor.authConfig) return { type: "none" };
  try {
    const auth = decryptJson<RequestAuth>(monitor.authConfig);
    return auth;
  } catch (error) {
    throw new Error(`Stored authentication could not be decrypted: ${(error as Error).message}`);
  }
}

function applyAuthHeaders(monitor: Monitor, headers: Record<string, string>): Record<string, string> {
  const auth = requestAuth(monitor);
  if (auth.type === "basic") {
    headers.authorization = `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString("base64")}`;
  } else if (auth.type === "bearer") {
    headers.authorization = `Bearer ${auth.token}`;
  }
  return headers;
}

function isResponseSlow(monitor: Monitor, elapsed: number): boolean {
  return monitor.responseTimeThresholdMs !== null && elapsed > monitor.responseTimeThresholdMs;
}

function cleanMessage(message: string): string {
  return message.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, "Bearer ••••").slice(0, 1200);
}

function classifyError(error: unknown): { errorType: ErrorType; message: string; engine: boolean } {
  if (error instanceof SsrfError) {
    return { errorType: "ssrf_blocked", message: error.message, engine: true };
  }
  const err = error as NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException; name?: string };
  const code = err?.code ?? err?.cause?.code ?? "";
  const message = cleanMessage(err?.cause?.message ?? err?.message ?? "Unknown monitoring error");

  if (err?.name === "AbortError" || err?.name === "TimeoutError" || /TIMEOUT/.test(String(code))) {
    return { errorType: "timeout", message: "The target did not respond before the timeout", engine: false };
  }
  if (error instanceof DnsResolutionError) {
    if (["ENOTFOUND", "ENODATA"].includes(String(code))) {
      return { errorType: "dns", message: "DNS resolution failed for the target", engine: false };
    }
    return {
      errorType: "dns",
      message: `DNS resolver temporarily unavailable: ${message}`,
      engine: true,
    };
  }
  if (["ENOTFOUND", "ENODATA"].includes(String(code))) {
    return { errorType: "dns", message: "DNS resolution failed for the target", engine: false };
  }
  if (["EAI_AGAIN", "EAI_FAIL", "ESERVFAIL", "ETIMEOUT"].includes(String(code))) {
    return {
      errorType: "dns",
      message: `DNS resolver temporarily unavailable: ${message}`,
      engine: true,
    };
  }
  if (
    [
      "ECONNREFUSED",
      "ECONNRESET",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "EPIPE",
      "UND_ERR_SOCKET",
      "UND_ERR_CLOSED",
    ].includes(String(code))
  ) {
    return { errorType: "connection", message, engine: false };
  }
  if (
    /CERT|TLS|SSL|UNABLE_TO_VERIFY|SELF_SIGNED|DEPTH_ZERO/.test(String(code)) ||
    /certificate|tls|ssl/i.test(message)
  ) {
    return { errorType: "tls", message, engine: false };
  }
  return { errorType: "engine_error", message, engine: true };
}

function baseMetadata(monitor: Monitor, maintenance: ActiveMaintenance | null): Record<string, unknown> {
  return {
    monitorType: monitor.type,
    target: monitor.target,
    maintenanceWindowId: maintenance?.windowId ?? null,
    maintenanceWindowName: maintenance?.name ?? null,
    checkedBy: getEnv().WORKER_LOCATION,
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(message), { code: "ETIMEDOUT" })), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

function isRetryableHttpError(error: unknown): boolean {
  const err = error as NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException; name?: string };
  const code = String(err?.code ?? err?.cause?.code ?? "");
  if (error instanceof SsrfError || error instanceof DnsResolutionError) {
    // NXDOMAIN is a real target failure. EAI_AGAIN/ESERVFAIL is transient.
    return /EAI_AGAIN|EAI_FAIL|ESERVFAIL|ETIMEDOUT|ETIMEOUT/.test(code);
  }
  if (/TLS|SSL|CERT|UNABLE_TO_VERIFY|SELF_SIGNED|DEPTH_ZERO/.test(code)) return false;
  return (
    err?.name === "AbortError" ||
    err?.name === "TimeoutError" ||
    /TIMEOUT|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_SOCKET|UND_ERR_CLOSED|UND_ERR_CONNECT_TIMEOUT/.test(
      code,
    )
  );
}

async function checkHttp(monitor: Monitor, allowPrivate: boolean, maintenance: ActiveMaintenance | null): Promise<CheckOutcome> {
  const headers = applyAuthHeaders(monitor, requestHeaders(monitor));
  const hasBody = !["GET", "HEAD"].includes(monitor.method) && Boolean(monitor.requestBody);
  if (hasBody && !Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
    headers["content-type"] = "application/json";
  }
  let response: Awaited<ReturnType<typeof safeHttpRequest>> | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await safeHttpRequest({
        url: monitor.target,
        method: monitor.method,
        headers,
        body: hasBody ? monitor.requestBody ?? undefined : undefined,
        timeoutMs: monitor.timeoutMs,
        allowPrivate,
        verifyTls: monitor.config?.verifyTls !== false,
        maxBytes: monitor.type === "keyword" ? 2 * 1024 * 1024 : 512 * 1024,
      });
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 0 && isRetryableHttpError(error)) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      throw error;
    }
  }
  if (!response) throw lastError;
  const metadata = {
    ...baseMetadata(monitor, maintenance),
    finalUrl: response.finalUrl,
    redirects: response.redirects,
    contentType: String(response.headers["content-type"] ?? ""),
    server: String(response.headers.server ?? ""),
    bodyTruncated: response.bodyTruncated,
  };
  const elapsed = response.responseTimeMs;

  if (!monitor.expectedStatusCodes.includes(response.statusCode)) {
    return {
      status: "down",
      responseTimeMs: elapsed,
      httpStatusCode: response.statusCode,
      errorType: "http_status",
      errorMessage: `Expected HTTP ${monitor.expectedStatusCodes.join(" or ")} but received ${response.statusCode}`,
      isEngineError: false,
      metadata,
    };
  }

  if (monitor.type === "keyword") {
    const haystack = monitor.keywordCaseSensitive ? response.body : response.body.toLowerCase();
    const needle = monitor.keywordCaseSensitive
      ? monitor.expectedKeyword ?? ""
      : (monitor.expectedKeyword ?? "").toLowerCase();
    if (!haystack.includes(needle)) {
      return {
        status: "down",
        responseTimeMs: elapsed,
        httpStatusCode: response.statusCode,
        errorType: "keyword_missing",
        errorMessage: "The expected keyword was not found in the response body",
        isEngineError: false,
        metadata,
      };
    }
  }

  return {
    status: isResponseSlow(monitor, elapsed) ? "degraded" : "up",
    responseTimeMs: elapsed,
    httpStatusCode: response.statusCode,
    errorType: null,
    errorMessage: null,
    isEngineError: false,
    metadata,
  };
}

async function checkPing(monitor: Monitor, allowPrivate: boolean, maintenance: ActiveMaintenance | null): Promise<CheckOutcome> {
  const resolved = await resolveAndValidateHost(monitor.target, allowPrivate);
  const host = resolved.addresses[0]!.address;
  const timeoutSeconds = Math.max(1, Math.ceil(monitor.timeoutMs / 1000));
  const args =
    process.platform === "win32"
      ? ["-n", "1", "-w", String(monitor.timeoutMs), host]
      : ["-c", "1", "-W", String(timeoutSeconds), host];
  const started = performance.now();
  try {
    const { stdout } = await execFileAsync("ping", args, {
      timeout: monitor.timeoutMs + 2000,
      windowsHide: true,
      maxBuffer: 64 * 1024,
    });
    const elapsed = Math.round(performance.now() - started);
    const match = /time[=<]\s*([\d.]+)\s*ms/i.exec(stdout);
    const pingMs = match ? Math.round(Number(match[1])) : elapsed;
    return {
      status: isResponseSlow(monitor, pingMs) ? "degraded" : "up",
      responseTimeMs: pingMs,
      httpStatusCode: null,
      errorType: null,
      errorMessage: null,
      isEngineError: false,
      metadata: {
        ...baseMetadata(monitor, maintenance),
        resolvedAddress: host,
        packetLossPercent: 0,
      },
    };
  } catch (error) {
    const elapsed = Math.round(performance.now() - started);
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") {
      return {
        status: "unknown",
        responseTimeMs: null,
        httpStatusCode: null,
        errorType: "engine_error",
        errorMessage: "The ping binary is not available in the monitoring worker",
        isEngineError: true,
        metadata: baseMetadata(monitor, maintenance),
      };
    }
    return {
      status: "down",
      responseTimeMs: elapsed,
      httpStatusCode: null,
      errorType: /timed? ?out/i.test(`${err.message} ${err.stderr ?? ""}`) ? "timeout" : "connection",
      errorMessage: cleanMessage(err.stderr || err.message || "Ping failed"),
      isEngineError: false,
      metadata: { ...baseMetadata(monitor, maintenance), resolvedAddress: host },
    };
  }
}

async function checkTcp(monitor: Monitor, allowPrivate: boolean, maintenance: ActiveMaintenance | null): Promise<CheckOutcome> {
  const port = configNumber(monitor, "port", 80);
  const resolved = await resolveAndValidateHost(monitor.target, allowPrivate);
  const address = resolved.addresses[0]!;
  const started = performance.now();
  return new Promise<CheckOutcome>((resolve) => {
    let settled = false;
    const finish = (outcome: CheckOutcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      clearTimeout(timer);
      resolve(outcome);
    };
    const socket = net.connect({ host: address.address, port, family: address.family });
    const timer = setTimeout(() => {
      finish({
        status: "down",
        responseTimeMs: Math.round(performance.now() - started),
        httpStatusCode: null,
        errorType: "timeout",
        errorMessage: `TCP connection to port ${port} timed out`,
        isEngineError: false,
        metadata: { ...baseMetadata(monitor, maintenance), resolvedAddress: address.address, port },
      });
    }, monitor.timeoutMs);
    socket.once("connect", () => {
      const elapsed = Math.round(performance.now() - started);
      finish({
        status: isResponseSlow(monitor, elapsed) ? "degraded" : "up",
        responseTimeMs: elapsed,
        httpStatusCode: null,
        errorType: null,
        errorMessage: null,
        isEngineError: false,
        metadata: { ...baseMetadata(monitor, maintenance), resolvedAddress: address.address, port },
      });
    });
    socket.once("error", (error) => {
      const classified = classifyError(error);
      finish({
        status: classified.engine ? "unknown" : "down",
        responseTimeMs: Math.round(performance.now() - started),
        httpStatusCode: null,
        errorType: classified.errorType,
        errorMessage: `TCP connection to port ${port} failed: ${classified.message}`,
        isEngineError: classified.engine,
        metadata: { ...baseMetadata(monitor, maintenance), resolvedAddress: address.address, port },
      });
    });
  });
}

class DnsEngineError extends Error {}

async function resolveDnsOverHttps(target: string, recordType: string, timeoutMs: number): Promise<string[]> {
  const endpoints = [
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(target)}&type=${recordType}`,
    `https://dns.google/resolve?name=${encodeURIComponent(target)}&type=${recordType}`,
  ];
  let lastError: Error | null = null;
  for (const endpoint of endpoints) {
    try {
      const response = await safeHttpRequest({
        url: endpoint,
        method: "GET",
        headers: { accept: "application/dns-json" },
        timeoutMs,
        maxBytes: 256 * 1024,
        allowPrivate: false,
      });
      if (response.statusCode !== 200) throw new Error(`DoH returned HTTP ${response.statusCode}`);
      const data = JSON.parse(response.body) as {
        Status?: number;
        Answer?: Array<{ type?: number; data?: string }>;
      };
      if (data.Status === 3) return [];
      if (!Array.isArray(data.Answer)) return [];
      return data.Answer.map((answer) => String(answer.data ?? "").replace(/\.$/, "").replace(/^"|"$/g, "")).filter(Boolean);
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw new DnsEngineError(`DNS resolver unavailable: ${lastError?.message ?? "unknown error"}`);
}

async function resolveDnsRecords(
  target: string,
  recordType: string,
  timeoutMs: number,
): Promise<{ records: string[]; resolver: "system" | "doh" }> {
  try {
    if (recordType === "A") return { records: await withTimeout(dns.resolve4(target), timeoutMs, "DNS timeout"), resolver: "system" };
    if (recordType === "AAAA") return { records: await withTimeout(dns.resolve6(target), timeoutMs, "DNS timeout"), resolver: "system" };
    if (recordType === "CNAME") return { records: await withTimeout(dns.resolveCname(target), timeoutMs, "DNS timeout"), resolver: "system" };
    if (recordType === "NS") return { records: await withTimeout(dns.resolveNs(target), timeoutMs, "DNS timeout"), resolver: "system" };
    if (recordType === "TXT")
      return {
        records: (await withTimeout(dns.resolveTxt(target), timeoutMs, "DNS timeout")).map((r) => r.join("")),
        resolver: "system",
      };
    if (recordType === "MX")
      return {
        records: (await withTimeout(dns.resolveMx(target), timeoutMs, "DNS timeout")).map(
          (r) => `${r.priority} ${r.exchange}`,
        ),
        resolver: "system",
      };
    return { records: [], resolver: "system" };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const engineLevelCodes = ["ECONNREFUSED", "ETIMEOUT", "ESERVFAIL", "ECONNRESET", "EAI_AGAIN"];
    if (!engineLevelCodes.includes(String(err.code))) {
      if (err.code === "ENOTFOUND" || err.code === "ENODATA") return { records: [], resolver: "system" };
      throw error;
    }
    return { records: await resolveDnsOverHttps(target, recordType, timeoutMs), resolver: "doh" };
  }
}

async function checkDns(monitor: Monitor, allowPrivate: boolean, maintenance: ActiveMaintenance | null): Promise<CheckOutcome> {
  await resolveAndValidateHost(monitor.target, allowPrivate);
  const recordType = configString(monitor, "recordType", "A").toUpperCase();
  const started = performance.now();
  try {
    const resolved = await resolveDnsRecords(monitor.target, recordType, monitor.timeoutMs);
    const records = resolved.records;

    const elapsed = Math.round(performance.now() - started);
    const expected = configString(monitor, "expectedValue").trim();
    const metadata = { ...baseMetadata(monitor, maintenance), recordType, resolver: resolved.resolver, records: records.slice(0, 20) };
    if (expected) {
      const found = records.some((record) =>
        monitor.keywordCaseSensitive
          ? record.includes(expected)
          : record.toLowerCase().includes(expected.toLowerCase()),
      );
      if (!found) {
        return {
          status: "down",
          responseTimeMs: elapsed,
          httpStatusCode: null,
          errorType: "dns",
          errorMessage: `Expected DNS ${recordType} value was not found`,
          isEngineError: false,
          metadata,
        };
      }
    }
    if (records.length === 0) {
      return {
        status: "down",
        responseTimeMs: elapsed,
        httpStatusCode: null,
        errorType: "dns",
        errorMessage: `No ${recordType} records were returned`,
        isEngineError: false,
        metadata,
      };
    }
    return {
      status: "up",
      responseTimeMs: elapsed,
      httpStatusCode: null,
      errorType: null,
      errorMessage: null,
      isEngineError: false,
      metadata,
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const elapsed = Math.round(performance.now() - started);
    if (error instanceof DnsEngineError) {
      return {
        status: "unknown",
        responseTimeMs: elapsed,
        httpStatusCode: null,
        errorType: "engine_error",
        errorMessage: error.message,
        isEngineError: true,
        metadata: { ...baseMetadata(monitor, maintenance), recordType },
      };
    }
    if (err.code === "ETIMEDOUT") {
      return {
        status: "down",
        responseTimeMs: elapsed,
        httpStatusCode: null,
        errorType: "timeout",
        errorMessage: "DNS query timed out",
        isEngineError: false,
        metadata: { ...baseMetadata(monitor, maintenance), recordType },
      };
    }
    return {
      status: "down",
      responseTimeMs: elapsed,
      httpStatusCode: null,
      errorType: "dns",
      errorMessage: cleanMessage(err.message || "DNS lookup failed"),
      isEngineError: false,
      metadata: { ...baseMetadata(monitor, maintenance), recordType },
    };
  }
}

async function checkSsl(monitor: Monitor, allowPrivate: boolean, maintenance: ActiveMaintenance | null): Promise<CheckOutcome> {
  const port = configNumber(monitor, "port", 443);
  const warnDays = configNumber(monitor, "warnDays", 30);
  const resolved = await resolveAndValidateHost(monitor.target, allowPrivate);
  const address = resolved.addresses[0]!;
  const started = performance.now();
  return new Promise<CheckOutcome>((resolve) => {
    let settled = false;
    const finish = (outcome: CheckOutcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      clearTimeout(timer);
      resolve(outcome);
    };
    const socket = tls.connect({
      host: address.address,
      port,
      servername: net.isIP(monitor.target) ? undefined : monitor.target,
      rejectUnauthorized: false,
      timeout: monitor.timeoutMs,
    });
    const timer = setTimeout(() => {
      finish({
        status: "down",
        responseTimeMs: Math.round(performance.now() - started),
        httpStatusCode: null,
        errorType: "timeout",
        errorMessage: "TLS handshake timed out",
        isEngineError: false,
        metadata: { ...baseMetadata(monitor, maintenance), port, resolvedAddress: address.address },
      });
    }, monitor.timeoutMs);

    socket.once("secureConnect", () => {
      const elapsed = Math.round(performance.now() - started);
      const cert = socket.getPeerCertificate();
      const expires = cert?.valid_to ? new Date(cert.valid_to) : null;
      const metadata = {
        ...baseMetadata(monitor, maintenance),
        port,
        resolvedAddress: address.address,
        issuer: cert?.issuer?.O ?? cert?.issuer?.CN ?? null,
        subject: cert?.subject?.CN ?? null,
        authorized: socket.authorized,
        authorizationError: socket.authorizationError ? String(socket.authorizationError) : null,
        daysRemaining: expires ? Math.ceil((expires.getTime() - Date.now()) / 86_400_000) : null,
      };
      if (!expires) {
        finish({
          status: "unknown",
          responseTimeMs: elapsed,
          httpStatusCode: null,
          errorType: "engine_error",
          errorMessage: "TLS certificate expiry could not be determined",
          isEngineError: true,
          metadata,
        });
        return;
      }
      const days = (expires.getTime() - Date.now()) / 86_400_000;
      if (days < 0) {
        finish({
          status: "down",
          responseTimeMs: elapsed,
          httpStatusCode: null,
          errorType: "ssl",
          errorMessage: "The TLS certificate has expired",
          isEngineError: false,
          metadata,
          sslExpiresAt: expires,
        });
        return;
      }
      if (!socket.authorized) {
        finish({
          status: "down",
          responseTimeMs: elapsed,
          httpStatusCode: null,
          errorType: "tls",
          errorMessage: `TLS certificate is not trusted: ${String(socket.authorizationError ?? "unknown error")}`,
          isEngineError: false,
          metadata,
          sslExpiresAt: expires,
        });
        return;
      }
      finish({
        status: days <= warnDays ? "degraded" : "up",
        responseTimeMs: elapsed,
        httpStatusCode: null,
        errorType: null,
        errorMessage: null,
        isEngineError: false,
        metadata,
        sslExpiresAt: expires,
      });
    });
    socket.once("error", (error) => {
      const classified = classifyError(error);
      finish({
        status: classified.engine ? "unknown" : "down",
        responseTimeMs: Math.round(performance.now() - started),
        httpStatusCode: null,
        errorType: classified.errorType,
        errorMessage: `TLS connection failed: ${classified.message}`,
        isEngineError: classified.engine,
        metadata: { ...baseMetadata(monitor, maintenance), port, resolvedAddress: address.address },
      });
    });
  });
}

type RdapResponse = {
  events?: Array<{ eventAction?: string; eventDate?: string }>;
  status?: string[];
};

async function checkDomain(monitor: Monitor, maintenance: ActiveMaintenance | null): Promise<CheckOutcome> {
  const warnDays = configNumber(monitor, "warnDays", 30);
  const started = performance.now();
  const response = await safeHttpRequest({
    url: `https://rdap.org/domain/${encodeURIComponent(monitor.target)}`,
    method: "GET",
    timeoutMs: Math.max(monitor.timeoutMs, 15000),
    allowPrivate: false,
    maxBytes: 512 * 1024,
  });
  const elapsed = Math.round(performance.now() - started);
  if (response.statusCode === 404) {
    return {
      status: "down",
      responseTimeMs: elapsed,
      httpStatusCode: 404,
      errorType: "domain",
      errorMessage: "RDAP has no registration record for this domain",
      isEngineError: false,
      metadata: baseMetadata(monitor, maintenance),
    };
  }
  if (response.statusCode !== 200) {
    return {
      status: "unknown",
      responseTimeMs: elapsed,
      httpStatusCode: response.statusCode,
      errorType: "engine_error",
      errorMessage: `RDAP lookup failed with HTTP ${response.statusCode}`,
      isEngineError: true,
      metadata: baseMetadata(monitor, maintenance),
    };
  }
  let data: RdapResponse;
  try {
    data = JSON.parse(response.body) as RdapResponse;
  } catch {
    return {
      status: "unknown",
      responseTimeMs: elapsed,
      httpStatusCode: response.statusCode,
      errorType: "engine_error",
      errorMessage: "RDAP returned an invalid response",
      isEngineError: true,
      metadata: baseMetadata(monitor, maintenance),
    };
  }
  const expiration = data.events?.find((e) => e.eventAction?.toLowerCase() === "expiration")?.eventDate;
  if (!expiration) {
    return {
      status: "unknown",
      responseTimeMs: elapsed,
      httpStatusCode: response.statusCode,
      errorType: "engine_error",
      errorMessage: "The registry did not expose a domain expiration event",
      isEngineError: true,
      metadata: baseMetadata(monitor, maintenance),
    };
  }
  const expires = new Date(expiration);
  if (Number.isNaN(expires.getTime())) {
    return {
      status: "unknown",
      responseTimeMs: elapsed,
      httpStatusCode: response.statusCode,
      errorType: "engine_error",
      errorMessage: "RDAP returned an unparseable expiration date",
      isEngineError: true,
      metadata: baseMetadata(monitor, maintenance),
    };
  }
  const days = (expires.getTime() - Date.now()) / 86_400_000;
  const metadata = {
    ...baseMetadata(monitor, maintenance),
    daysRemaining: Math.floor(days),
    domainStatus: data.status ?? [],
    rdapFinalUrl: response.finalUrl,
  };
  if (days < 0) {
    return {
      status: "down",
      responseTimeMs: elapsed,
      httpStatusCode: response.statusCode,
      errorType: "domain",
      errorMessage: "The domain registration has expired",
      isEngineError: false,
      metadata,
      domainExpiresAt: expires,
    };
  }
  return {
    status: days <= warnDays ? "degraded" : "up",
    responseTimeMs: elapsed,
    httpStatusCode: response.statusCode,
    errorType: null,
    errorMessage: null,
    isEngineError: false,
    metadata,
    domainExpiresAt: expires,
  };
}

function checkHeartbeat(monitor: Monitor, maintenance: ActiveMaintenance | null): CheckOutcome {
  const now = Date.now();
  const last = monitor.lastHeartbeatAt ? new Date(monitor.lastHeartbeatAt).getTime() : null;
  const deadline = (last ?? new Date(monitor.createdAt).getTime()) + (monitor.heartbeatIntervalSeconds + monitor.heartbeatGraceSeconds) * 1000;
  const metadata = {
    ...baseMetadata(monitor, maintenance),
    lastHeartbeatAt: monitor.lastHeartbeatAt ?? null,
    expectedEverySeconds: monitor.heartbeatIntervalSeconds,
    graceSeconds: monitor.heartbeatGraceSeconds,
  };
  if (now <= deadline) {
    return {
      status: "up",
      responseTimeMs: null,
      httpStatusCode: null,
      errorType: null,
      errorMessage: null,
      isEngineError: false,
      metadata,
    };
  }
  return {
    status: "down",
    responseTimeMs: null,
    httpStatusCode: null,
    errorType: "heartbeat_missing",
    errorMessage: last
      ? "No heartbeat received within the expected interval and grace period"
      : "No heartbeat has ever been received",
    isEngineError: false,
    metadata,
  };
}

export async function executeCheck(monitor: Monitor, maintenance: ActiveMaintenance | null = null): Promise<CheckOutcome> {
  const allowPrivate = Boolean(monitor.allowPrivateTargets && getEnv().WORKER_ALLOW_PRIVATE_TARGETS);
  try {
    switch (monitor.type) {
      case "http":
      case "api":
      case "keyword":
        return await checkHttp(monitor, allowPrivate, maintenance);
      case "ping":
        return await checkPing(monitor, allowPrivate, maintenance);
      case "tcp":
        return await checkTcp(monitor, allowPrivate, maintenance);
      case "dns":
        return await checkDns(monitor, allowPrivate, maintenance);
      case "ssl":
        return await checkSsl(monitor, allowPrivate, maintenance);
      case "domain":
        return await checkDomain(monitor, maintenance);
      case "heartbeat":
        return checkHeartbeat(monitor, maintenance);
      default:
        return {
          status: "unknown",
          responseTimeMs: null,
          httpStatusCode: null,
          errorType: "invalid_config",
          errorMessage: `Unsupported monitor type: ${String(monitor.type)}`,
          isEngineError: true,
          metadata: baseMetadata(monitor, maintenance),
        };
    }
  } catch (error) {
    const classified = classifyError(error);
    return {
      status: classified.engine ? "unknown" : "down",
      responseTimeMs: null,
      httpStatusCode: null,
      errorType: classified.errorType,
      errorMessage: classified.message,
      isEngineError: classified.engine,
      metadata: baseMetadata(monitor, maintenance),
    };
  }
}
