import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { apiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getRequestIp } from "@/lib/http";
import {
  findStatusPage,
  hasStatusPageAccess,
  statusPageAccessToken,
  statusPageCookieName,
} from "@/lib/status-page";

export const runtime = "nodejs";
type Params = { params: Promise<{ slug: string }> };

export async function POST(req: Request, { params }: Params) {
  try {
    const { slug } = await params;
    const ip = getRequestIp(req);
    const limit = await rateLimit(`status-unlock:${slug}:${ip}`, 8, 300);
    if (!limit.allowed) {
      return Response.json({ error: "Too many attempts. Try again later." }, { status: 429 });
    }
    const page = await findStatusPage(slug);
    if (!page) return Response.json({ error: "Status page not found" }, { status: 404 });
    if (!page.passwordHash) return Response.json({ ok: true });
    const body = (await req.json().catch(() => ({}))) as { password?: string };
    if (!body.password || !(await bcrypt.compare(body.password, page.passwordHash))) {
      return Response.json({ error: "Incorrect password" }, { status: 401 });
    }
    const store = await cookies();
    const token = statusPageAccessToken(page.id, page.passwordHash);
    if (!hasStatusPageAccess(page.id, page.passwordHash, token)) {
      return Response.json({ error: "Unable to issue access token" }, { status: 500 });
    }
    store.set(statusPageCookieName(page.id), token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
