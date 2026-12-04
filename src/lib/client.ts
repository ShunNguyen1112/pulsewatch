"use client";

import useSWR, { type SWRConfiguration } from "swr";

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(message: string, status: number, code = "error", details?: unknown) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    if (contentType.includes("application/json")) {
      const data = await response.json().catch(() => ({}));
      throw new ApiClientError(data.error ?? `Request failed (${response.status})`, response.status, data.code, data.details);
    }
    throw new ApiClientError(`Request failed (${response.status})`, response.status);
  }
  if (contentType.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as T;
}

export async function apiFetch<T>(url: string, options: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = options;
  const response = await fetch(url, {
    ...rest,
    headers: {
      ...(json !== undefined ? { "content-type": "application/json" } : {}),
      ...(headers ?? {}),
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    credentials: "same-origin",
  });
  return parseResponse<T>(response);
}

export function useApi<T>(url: string | null, config?: SWRConfiguration<T>) {
  const result = useSWR<T, ApiClientError>(url, (key: string) => apiFetch<T>(key), {
    revalidateOnFocus: true,
    // The local PGlite development database can return a transient portal
    // error under concurrent connections. Production PostgreSQL is immediate;
    // a short retry also covers ordinary network blips.
    shouldRetryOnError: true,
    errorRetryInterval: 700,
    errorRetryCount: 3,
    ...config,
  });
  return result;
}

export function usePolling<T>(url: string | null, intervalMs = 15_000) {
  return useApi<T>(url, {
    refreshInterval: intervalMs,
    revalidateOnFocus: true,
    keepPreviousData: true,
  });
}

export function downloadUrl(url: string) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}
