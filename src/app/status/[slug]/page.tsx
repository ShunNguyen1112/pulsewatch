import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Activity, CalendarClock, CheckCircle2, Clock3, ShieldCheck } from "lucide-react";
import { buildPublicStatusPage, findStatusPage, hasStatusPageAccess, statusPageCookieName } from "@/lib/status-page";
import { getSessionContext } from "@/lib/session";
import { StatusPageUnlock } from "@/components/status-page-unlock";
import { StatusBadge } from "@/components/status-badge";
import { UptimeBars } from "@/components/uptime-bars";
import { formatDateTime, formatDuration, formatPercent } from "@/lib/utils";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = await findStatusPage(slug);
  if (!page) return { title: "Status page not found" };
  return {
    title: `${page.name} · Status`,
    description: page.description ?? `Live system status for ${page.name}.`,
    robots: { index: page.visibility === "public", follow: true },
  };
}

const OVERALL = {
  operational: {
    label: "All Systems Operational",
    description: "All monitored services are responding normally.",
    dot: "bg-emerald-500",
    bg: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
  },
  partial_outage: {
    label: "Partial System Outage",
    description: "Some services are experiencing an outage.",
    dot: "bg-red-500",
    bg: "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200",
  },
  major_outage: {
    label: "Major System Outage",
    description: "A significant portion of services is unavailable.",
    dot: "bg-red-600",
    bg: "border-red-300 bg-red-100 text-red-950 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100",
  },
  degraded: {
    label: "Degraded Performance",
    description: "Services are available but responding slower than expected.",
    dot: "bg-orange-500",
    bg: "border-orange-200 bg-orange-50 text-orange-900 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-200",
  },
  maintenance: {
    label: "Scheduled Maintenance",
    description: "Services are undergoing planned maintenance.",
    dot: "bg-blue-500",
    bg: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200",
  },
} as const;

export default async function PublicStatusPage({ params }: Props) {
  const { slug } = await params;
  const page = await findStatusPage(slug);
  if (!page) notFound();

  const ctx = await getSessionContext();
  const isMember = ctx?.workspace.id === page.workspaceId;
  if (!page.isPublished && !isMember) notFound();

  const cookieStore = await cookies();
  const cookie = cookieStore.get(statusPageCookieName(page.id))?.value;
  const unlocked = hasStatusPageAccess(page.id, page.passwordHash, cookie);
  const needsPassword = Boolean(page.passwordHash) && !isMember && !unlocked;

  if (needsPassword) {
    return <StatusPageUnlock slug={page.slug} name={page.name} />;
  }
  if (page.visibility === "private" && !isMember && !unlocked) {
    notFound();
  }

  const data = await buildPublicStatusPage(slug);
  if (!data) notFound();
  const overall = OVERALL[data.overall];
  const grouped = data.groups.map((group) => ({
    name: group,
    services: data.services.filter((s) => s.group === group),
  }));

  return (
    <div className="min-h-screen bg-background" style={{ ["--brand" as string]: data.page.brandColor }}>
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5 sm:px-8">
          <div className="flex items-center gap-3">
            {data.page.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.page.logoUrl} alt="" className="h-9 w-9 rounded-md object-contain" />
            ) : (
              <div
                className="flex h-9 w-9 items-center justify-center rounded-lg text-white"
                style={{ backgroundColor: data.page.brandColor }}
              >
                <Activity className="h-5 w-5" />
              </div>
            )}
            <div>
              <h1 className="text-base font-semibold tracking-tight">{data.page.name}</h1>
              <p className="text-xs text-muted-foreground">System status</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            Live
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-10">
        {data.page.description && <p className="mb-6 max-w-2xl text-sm text-muted-foreground">{data.page.description}</p>}

        <section className={cn("flex items-start gap-3 rounded-lg border p-4 sm:items-center", overall.bg)}>
          <span className={cn("mt-1 h-2.5 w-2.5 shrink-0 rounded-full sm:mt-0", overall.dot)} />
          <div>
            <h2 className="text-sm font-semibold">{overall.label}</h2>
            <p className="mt-0.5 text-xs opacity-80">{overall.description}</p>
          </div>
        </section>

        <div className="mt-8 space-y-8">
          {grouped.length === 0 && (
            <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
              This status page does not have any services yet.
            </div>
          )}
          {grouped.map((group) => (
            <section key={group.name}>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{group.name}</h2>
              <div className="divide-y rounded-lg border bg-card">
                {group.services.map((service) => (
                  <div key={service.id} className="p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <StatusBadge status={service.status} />
                        <span className="truncate text-sm font-medium">{service.name}</span>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-muted-foreground">
                        <span className="tabular-nums">{formatPercent(service.uptimePercent, 2)} uptime</span>
                        <span className="tabular-nums">{data.page.visibility === "public" ? "90 days" : "90 days"}</span>
                      </div>
                    </div>
                    <UptimeBars history={service.history} days={90} />
                    <div className="mt-2 flex justify-between text-[10px] text-muted-foreground">
                      <span>90 days ago</span>
                      <span>Today</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        {data.incidents.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-3 text-sm font-semibold">Incident history</h2>
            <div className="space-y-3">
              {data.incidents.map((incident) => (
                <article key={incident.id} className="rounded-lg border bg-card">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={incident.resolvedAt ? "up" : "down"} />
                        <h3 className="text-sm font-medium">{incident.title}</h3>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {incident.monitorName} · {formatDateTime(incident.startedAt)} ·{" "}
                        {incident.resolvedAt ? "Resolved" : "Ongoing"}
                      </p>
                    </div>
                    {incident.durationSeconds !== null && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock3 className="h-3.5 w-3.5" />
                        {formatDuration(incident.durationSeconds)}
                      </span>
                    )}
                  </div>
                  {incident.updates.length > 0 && (
                    <div className="divide-y">
                      {incident.updates.map((update) => (
                        <div key={update.id} className="p-4">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs font-medium capitalize">{update.status}</span>
                            <span className="text-[11px] text-muted-foreground">{formatDateTime(update.publishedAt)}</span>
                          </div>
                          <p className="mt-1 text-sm text-muted-foreground">{update.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {data.maintenance.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <CalendarClock className="h-4 w-4" /> Scheduled maintenance
            </h2>
            <div className="space-y-2">
              {data.maintenance.map((window) => (
                <div key={window.id} className="rounded-lg border bg-card p-4">
                  <p className="text-sm font-medium">{window.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatDateTime(window.startsAt)} – {formatDateTime(window.endsAt)}
                  </p>
                  {window.description && <p className="mt-2 text-sm text-muted-foreground">{window.description}</p>}
                </div>
              ))}
            </div>
          </section>
        )}

        <footer className="mt-12 flex flex-col items-center justify-between gap-3 border-t pt-6 text-xs text-muted-foreground sm:flex-row">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" /> Updated {formatDateTime(data.updatedAt)}
          </span>
          <span>Powered by PulseWatch</span>
        </footer>
      </main>
    </div>
  );
}
