import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { Activity, BarChart3, BellRing, ShieldCheck } from "lucide-react";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  const session = await auth();
  if (session?.user?.id) redirect("/dashboard");
  const { callbackUrl, error } = await searchParams;
  const safeCallback = callbackUrl && callbackUrl.startsWith("/") ? callbackUrl : "/dashboard";

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r bg-muted/30 p-10 lg:flex xl:p-14">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Activity className="h-4.5 w-4.5" />
          </div>
          <span className="text-[15px] font-semibold tracking-tight">PulseWatch</span>
        </div>

        <div className="max-w-md">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight">
            Know before your customers do.
          </h1>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            Uptime checks, incident response and SLA reporting in one operational workspace. Built to run on your own
            infrastructure.
          </p>
          <div className="mt-8 grid gap-5">
            {[
              { icon: BarChart3, title: "Real checks, real history", text: "HTTP, API, DNS, TCP, SSL, domain, ping and heartbeat monitors." },
              { icon: BellRing, title: "Alert only when it matters", text: "Failure thresholds, maintenance suppression, escalation and repeat rules." },
              { icon: ShieldCheck, title: "Private by default", text: "Workspace isolation, RBAC, audit logs and SSRF protection out of the box." },
            ].map((item) => (
              <div key={item.title} className="flex gap-3">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border bg-background">
                  <item.icon className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Self-hosted · Open source · No per-monitor fees</p>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Activity className="h-4.5 w-4.5" />
            </div>
            <span className="font-semibold tracking-tight">PulseWatch</span>
          </div>
          <h2 className="text-xl font-semibold tracking-tight">Sign in to your workspace</h2>
          <p className="mt-1 text-sm text-muted-foreground">Use the account provided by your workspace owner.</p>
          <LoginForm callbackUrl={safeCallback} initialError={error} />
          <p className="mt-6 text-center text-sm text-muted-foreground">
            New to PulseWatch?{" "}
            <Link href="/register" className="font-medium text-foreground underline underline-offset-4">
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
