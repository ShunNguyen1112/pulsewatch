import { and, count, eq, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { incidents } from "@/db/schema";
import { requireSession } from "@/lib/session";
import { AppShell } from "@/components/app-shell";
import { WorkspaceProvider, type SessionWorkspace } from "@/components/workspace-provider";
import { TooltipProvider } from "@/components/ui/tooltip";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireSession();
  const [open] = await getDb()
    .select({ value: count() })
    .from(incidents)
    .where(and(eq(incidents.workspaceId, ctx.workspace.id), ne(incidents.status, "resolved")));

  const workspaces: SessionWorkspace[] = ctx.workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    timezone: workspace.timezone,
    brandColor: workspace.brandColor,
    role: workspace.role,
  }));

  return (
    <WorkspaceProvider
      value={{
        user: {
          id: ctx.user.id,
          name: ctx.user.name,
          email: ctx.user.email,
          image: ctx.user.image,
          timezone: ctx.user.timezone,
        },
        workspace: {
          id: ctx.workspace.id,
          name: ctx.workspace.name,
          slug: ctx.workspace.slug,
          timezone: ctx.workspace.timezone,
          brandColor: ctx.workspace.brandColor,
          role: ctx.workspace.role,
        },
        workspaces,
        role: ctx.role,
      }}
    >
      <TooltipProvider delayDuration={200}>
        <AppShell openIncidents={Number(open?.value ?? 0)}>{children}</AppShell>
      </TooltipProvider>
    </WorkspaceProvider>
  );
}
