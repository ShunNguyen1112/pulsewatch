import type { NextRequest } from "next/server";

export function getRequestIp(req?: Request | NextRequest | null): string {
  if (!req) return "unknown";
  const headers = req.headers;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim().slice(0, 100);
  const real = headers.get("x-real-ip");
  if (real) return real.trim().slice(0, 100);
  return headers.get("cf-connecting-ip")?.trim().slice(0, 100) ?? "unknown";
}

export function getUserAgent(req?: Request | NextRequest | null): string {
  return req?.headers.get("user-agent")?.slice(0, 500) ?? "unknown";
}

export function getBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}
