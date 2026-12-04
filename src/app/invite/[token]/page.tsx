import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { AlertTriangle, Activity } from "lucide-react";
import { getDb } from "@/db";
import { users, workspaceInvites, workspaces } from "@/db/schema";
import { getSessionUser } from "@/lib/session";
import { sha256 } from "@/lib/crypto";
import { AcceptInviteButton } from "@/components/auth/accept-invite-button";
import { RegisterForm } from "@/components/auth/register-form";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Workspace invitation", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();
  const [invite] = await db
    .select({
      id: workspaceInvites.id,
      email: workspaceInvites.email,
      role: workspaceInvites.role,
      status: workspaceInvites.status,
      expiresAt: workspaceInvites.expiresAt,
      workspaceName: workspaces.name,
      inviterName: users.name,
    })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaceInvites.workspaceId, workspaces.id))
    .leftJoin(users, eq(workspaceInvites.invitedBy, users.id))
    .where(and(eq(workspaceInvites.tokenHash, sha256(token)), eq(workspaceInvites.status, "pending")))
    .limit(1);

  if (!invite || invite.expiresAt <= new Date()) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-md rounded-lg border bg-card p-8 text-center">
          <AlertTriangle className="mx-auto h-6 w-6 text-amber-500" />
          <h1 className="mt-3 text-lg font-semibold">Invitation unavailable</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            This invitation is invalid, revoked or expired. Ask the workspace owner for a new link.
          </p>
          <Link href="/login" className="mt-5 inline-block text-sm font-medium underline underline-offset-4">
            Go to sign in
          </Link>
        </div>
      </div>
    );
  }

  const user = await getSessionUser();
  const emailMatches = user?.email.toLowerCase() === invite.email.toLowerCase();

  return (
    <div className="flex min-h-screen items-center justify-center px-6 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Activity className="h-4.5 w-4.5" />
          </div>
          <span className="font-semibold tracking-tight">PulseWatch</span>
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Join {invite.workspaceName}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {invite.inviterName ? `${invite.inviterName} invited` : "You were invited to join"} this workspace as{" "}
          <span className="font-medium capitalize text-foreground">{invite.role}</span>. Invitation expires{" "}
          {formatDate(invite.expiresAt)}.
        </p>

        {user ? (
          emailMatches ? (
            <div className="mt-6 rounded-lg border bg-card p-5">
              <p className="text-sm">
                Signed in as <span className="font-medium">{user.email}</span>
              </p>
              <div className="mt-4">
                <AcceptInviteButton token={token} />
              </div>
            </div>
          ) : (
            <div className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              This invitation was sent to <strong>{invite.email}</strong>, but you are signed in as{" "}
              <strong>{user.email}</strong>. Sign out and sign in with the invited address.
            </div>
          )
        ) : (
          <div className="mt-6">
            <p className="mb-3 text-sm text-muted-foreground">
              Create an account for <span className="font-medium text-foreground">{invite.email}</span> to join.
            </p>
            <RegisterForm invite={{ token, email: invite.email, workspaceName: invite.workspaceName }} />
            <p className="mt-5 text-center text-sm text-muted-foreground">
              Already have an account?{" "}
              <Link href="/login" className="font-medium text-foreground underline underline-offset-4">
                Sign in
              </Link>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
