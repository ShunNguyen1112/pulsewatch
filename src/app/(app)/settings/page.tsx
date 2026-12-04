"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";
import { apiFetch, errorMessage, useApi, usePolling } from "@/lib/client";
import { can } from "@/lib/permissions";
import { useWorkspace } from "@/components/workspace-provider";
import { RETENTION_OPTIONS, ROLE_DESCRIPTIONS, ROLE_LABELS, TIMEZONES } from "@/lib/constants";
import { cn, formatDateTime, initials } from "@/lib/utils";
import type { MemberRole } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { PageHeader, Spinner } from "@/components/ui/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/confirm-dialog";

type Member = { id: string; userId: string; name: string; email: string; role: MemberRole; lastLoginAt: string | null; joinedAt: string };
type Invite = { id: string; email: string; role: MemberRole; status: string; expiresAt: string; createdAt: string; inviterName: string | null };
type ApiKey = { id: string; name: string; keyPrefix: string; scopes: string[]; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null; createdAt: string };
type WorkspaceSettings = {
  id: string;
  name: string;
  timezone: string;
  logoUrl: string | null;
  brandColor: string;
  settings: { allowPrivateTargets?: boolean; retentionDays?: number };
};
type WorkspaceEmailStatus = {
  configured: boolean;
  keyLast4: string | null;
  fromEmail: string | null;
  updatedAt: string | null;
  lastError: string | null;
};
type Health = {
  status: string;
  database: string;
  workers: Array<{ workerId: string; kind: string; status: string; lastSeenAt: string; jobsProcessed: number; version: string }>;
  queue: { queued: number; running: number; failed: number; oldestQueuedSeconds: number | null };
  responseTimeMs?: number;
  timestamp: string;
};

export default function SettingsPage() {
  const router = useRouter();
  const { user, workspace, role } = useWorkspace();
  const [tab, setTab] = useState("profile");
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailForm, setEmailForm] = useState({ resendApiKey: "", resendFromEmail: "" });
  const [profile, setProfile] = useState({ name: user.name, timezone: user.timezone, emailAlerts: true, weeklyDigest: false, productUpdates: false });
  const [password, setPassword] = useState({ current: "", next: "", confirm: "" });
  const [workspaceForm, setWorkspaceForm] = useState({ name: workspace.name, timezone: workspace.timezone, logoUrl: "", brandColor: workspace.brandColor, retentionDays: 90, allowPrivateTargets: false });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "operator" | "viewer">("viewer");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteEmailSent, setInviteEmailSent] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [keyScopes, setKeyScopes] = useState<string[]>(["read"]);
  const [keyExpiry, setKeyExpiry] = useState("");
  const [rawKey, setRawKey] = useState<string | null>(null);
  const [creatingKey, setCreatingKey] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Member | null>(null);
  const [removing, setRemoving] = useState(false);
  const [revokeKey, setRevokeKey] = useState<ApiKey | null>(null);
  const [revoking, setRevoking] = useState(false);

  const { data: meData } = useApi<{ user: { preferences?: Record<string, boolean> } }>("/api/me");
  const canManageWorkspace = can(role, "workspace:update");
  const canManageMembers = can(role, "members:invite");
  const canManageKeys = can(role, "api_keys:manage");
  const { data: settingsData, mutate: mutateWorkspace } = useApi<{ workspace: WorkspaceSettings }>(canManageWorkspace ? "/api/settings/workspace" : null);
  const { data: memberData, mutate: mutateMembers } = useApi<{ members: Member[] }>("/api/members");
  const { data: emailData, mutate: mutateEmail } = useApi<{ email: WorkspaceEmailStatus }>(canManageWorkspace ? "/api/settings/email" : null);
  const { data: inviteData, mutate: mutateInvites } = useApi<{ invites: Invite[] }>(canManageMembers ? "/api/invites" : null);
  const { data: keyData, mutate: mutateKeys } = useApi<{ keys: ApiKey[] }>(canManageKeys ? "/api/api-keys" : null);
  const { data: health, mutate: mutateHealth } = usePolling<Health>("/api/health", 30_000);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("tab");
    if (requested && ["profile", "workspace", "email", "members", "api-keys", "health"].includes(requested)) setTab(requested);
  }, []);

  useEffect(() => {
    if (meData?.user?.preferences) {
      setProfile((current) => ({
        ...current,
        emailAlerts: meData.user.preferences?.emailAlerts ?? true,
        weeklyDigest: meData.user.preferences?.weeklyDigest ?? false,
        productUpdates: meData.user.preferences?.productUpdates ?? false,
      }));
    }
  }, [meData]);

  useEffect(() => {
    if (settingsData?.workspace) {
      const ws = settingsData.workspace;
      setWorkspaceForm({
        name: ws.name,
        timezone: ws.timezone,
        logoUrl: ws.logoUrl ?? "",
        brandColor: ws.brandColor,
        retentionDays: ws.settings?.retentionDays ?? 90,
        allowPrivateTargets: ws.settings?.allowPrivateTargets ?? false,
      });
      setProfile((current) => ({ ...current, timezone: current.timezone || ws.timezone }));
    }
  }, [settingsData]);

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch("/api/settings/profile", {
        method: "PATCH",
        json: {
          name: profile.name,
          timezone: profile.timezone,
          preferences: { emailAlerts: profile.emailAlerts, weeklyDigest: profile.weeklyDigest, productUpdates: profile.productUpdates },
        },
      });
      toast.success("Profile updated");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (password.next !== password.confirm) {
      toast.error("New passwords do not match");
      return;
    }
    setSavingPassword(true);
    try {
      await apiFetch("/api/settings/profile", {
        method: "POST",
        json: { currentPassword: password.current, newPassword: password.next },
      });
      toast.success("Password changed");
      setPassword({ current: "", next: "", confirm: "" });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingPassword(false);
    }
  }

  async function saveWorkspace(event: React.FormEvent) {
    event.preventDefault();
    setSavingWorkspace(true);
    try {
      await apiFetch("/api/settings/workspace", {
        method: "PATCH",
        json: {
          name: workspaceForm.name,
          timezone: workspaceForm.timezone,
          logoUrl: workspaceForm.logoUrl || null,
          brandColor: workspaceForm.brandColor,
          retentionDays: workspaceForm.retentionDays,
          allowPrivateTargets: workspaceForm.allowPrivateTargets,
        },
      });
      toast.success("Workspace updated");
      mutateWorkspace();
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingWorkspace(false);
    }
  }

  useEffect(() => {
    if (emailData?.email) {
      setEmailForm((current) => ({
        ...current,
        resendFromEmail: emailData.email.fromEmail ?? "",
      }));
    }
  }, [emailData]);

  async function saveEmail(event: React.FormEvent) {
    event.preventDefault();
    setSavingEmail(true);
    try {
      await apiFetch("/api/settings/email", {
        method: "PATCH",
        json: {
          ...(emailForm.resendApiKey.trim() ? { resendApiKey: emailForm.resendApiKey.trim() } : {}),
          resendFromEmail: emailForm.resendFromEmail.trim(),
        },
      });
      setEmailForm((current) => ({ ...current, resendApiKey: "" }));
      toast.success("Email delivery settings saved");
      mutateEmail();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSavingEmail(false);
    }
  }

  async function removeEmailKey() {
    if (!window.confirm("Remove the Resend API key from this workspace? Email alerts will stop until a new key is saved.")) return;
    setSavingEmail(true);
    try {
      await apiFetch("/api/settings/email", {
        method: "PATCH",
        json: { clearApiKey: true, resendFromEmail: emailForm.resendFromEmail.trim() },
      });
      toast.success("Resend API key removed");
      mutateEmail();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSavingEmail(false);
    }
  }

  async function changeRole(member: Member, nextRole: MemberRole) {
    try {
      await apiFetch(`/api/members/${member.userId}`, { method: "PATCH", json: { role: nextRole } });
      toast.success(`${member.name} is now ${ROLE_LABELS[nextRole]}`);
      mutateMembers();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function removeMember() {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await apiFetch(`/api/members/${removeTarget.userId}`, { method: "DELETE" });
      toast.success("Member removed");
      setRemoveTarget(null);
      mutateMembers();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRemoving(false);
    }
  }

  async function sendInvite(event: React.FormEvent) {
    event.preventDefault();
    setInviting(true);
    try {
      const data = await apiFetch<{ link: string; emailSent: boolean }>("/api/invites", {
        method: "POST",
        json: { email: inviteEmail, role: inviteRole },
      });
      setInviteLink(data.link);
      setInviteEmailSent(data.emailSent);
      setInviteEmail("");
      mutateInvites();
      toast.success("Invitation created");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setInviting(false);
    }
  }

  async function revokeInvite(id: string) {
    try {
      await apiFetch(`/api/invites/${id}`, { method: "DELETE" });
      toast.success("Invitation revoked");
      mutateInvites();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function createKey(event: React.FormEvent) {
    event.preventDefault();
    if (keyScopes.length === 0) return toast.error("Select at least one scope");
    setCreatingKey(true);
    try {
      const data = await apiFetch<{ rawKey: string }>("/api/api-keys", {
        method: "POST",
        json: {
          name: keyName,
          scopes: keyScopes,
          expiresAt: keyExpiry ? new Date(`${keyExpiry}T23:59:59Z`).toISOString() : null,
        },
      });
      setRawKey(data.rawKey);
      setKeyName("");
      mutateKeys();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCreatingKey(false);
    }
  }

  async function doRevokeKey() {
    if (!revokeKey) return;
    setRevoking(true);
    try {
      await apiFetch(`/api/api-keys?id=${revokeKey.id}`, { method: "DELETE" });
      toast.success("API key revoked");
      setRevokeKey(null);
      mutateKeys();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="page-container">
      <PageHeader title="Settings" description="Manage your profile, workspace, team access and API credentials." />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="profile">Profile & security</TabsTrigger>
          {canManageWorkspace && <TabsTrigger value="workspace">Workspace</TabsTrigger>}
          {canManageWorkspace && <TabsTrigger value="email">Email delivery</TabsTrigger>}
          {canManageMembers && <TabsTrigger value="members">Members</TabsTrigger>}
          {canManageKeys && <TabsTrigger value="api-keys">API keys</TabsTrigger>}
          <TabsTrigger value="health">System health</TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Profile</CardTitle><CardDescription>Your name and notification preferences.</CardDescription></CardHeader>
              <CardContent>
                <form onSubmit={saveProfile} className="space-y-4">
                  <div className="space-y-1.5"><Label>Name</Label><Input value={profile.name} onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))} required /></div>
                  <div className="space-y-1.5"><Label>Email</Label><Input value={user.email} disabled className="bg-muted/40" /></div>
                  <div className="space-y-1.5"><Label>Timezone</Label><Select value={profile.timezone} onValueChange={(value) => setProfile((p) => ({ ...p, timezone: value }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{TIMEZONES.map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}</SelectContent></Select></div>
                  <div className="space-y-2 border-t pt-3">
                    <p className="text-xs font-medium">Notification preferences</p>
                    <PrefRow label="Incident emails" checked={profile.emailAlerts} onChange={(value) => setProfile((p) => ({ ...p, emailAlerts: value }))} />
                    <PrefRow label="Weekly digest" checked={profile.weeklyDigest} onChange={(value) => setProfile((p) => ({ ...p, weeklyDigest: value }))} />
                    <PrefRow label="Product updates" checked={profile.productUpdates} onChange={(value) => setProfile((p) => ({ ...p, productUpdates: value }))} />
                  </div>
                  <Button type="submit" disabled={savingProfile}>{savingProfile ? <Spinner className="mr-2" /> : null} Save profile</Button>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>Change password</CardTitle><CardDescription>Use at least 10 characters with upper, lower and a number.</CardDescription></CardHeader>
              <CardContent>
                <form onSubmit={changePassword} className="space-y-4">
                  <div className="space-y-1.5"><Label>Current password</Label><Input type="password" value={password.current} onChange={(e) => setPassword((p) => ({ ...p, current: e.target.value }))} autoComplete="current-password" required /></div>
                  <div className="space-y-1.5"><Label>New password</Label><Input type="password" value={password.next} onChange={(e) => setPassword((p) => ({ ...p, next: e.target.value }))} autoComplete="new-password" minLength={10} required /></div>
                  <div className="space-y-1.5"><Label>Confirm new password</Label><Input type="password" value={password.confirm} onChange={(e) => setPassword((p) => ({ ...p, confirm: e.target.value }))} autoComplete="new-password" required /></div>
                  <Button type="submit" variant="outline" disabled={savingPassword}>{savingPassword ? <Spinner className="mr-2" /> : null} Update password</Button>
                </form>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader><CardTitle>Account</CardTitle></CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <div className="flex items-center gap-3">
                <Avatar className="h-9 w-9"><AvatarFallback>{initials(user.name || user.email)}</AvatarFallback></Avatar>
                <div><p className="font-medium">{user.name}</p><p className="text-xs text-muted-foreground">{user.email}</p></div>
              </div>
              <Badge variant="outline" className="capitalize">{role}</Badge>
            </CardContent>
          </Card>
        </TabsContent>

        {canManageWorkspace && (
          <TabsContent value="workspace">
            <Card>
              <CardHeader><CardTitle>Workspace settings</CardTitle><CardDescription>Branding, reporting timezone and data retention.</CardDescription></CardHeader>
              <CardContent>
                <form onSubmit={saveWorkspace} className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5"><Label>Workspace name</Label><Input value={workspaceForm.name} onChange={(e) => setWorkspaceForm((w) => ({ ...w, name: e.target.value }))} required /></div>
                  <div className="space-y-1.5"><Label>Timezone</Label><Select value={workspaceForm.timezone} onValueChange={(value) => setWorkspaceForm((w) => ({ ...w, timezone: value }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{TIMEZONES.map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}</SelectContent></Select></div>
                  <div className="space-y-1.5"><Label>Logo URL</Label><Input value={workspaceForm.logoUrl} onChange={(e) => setWorkspaceForm((w) => ({ ...w, logoUrl: e.target.value }))} placeholder="https://example.com/logo.png" /></div>
                  <div className="space-y-1.5"><Label>Brand color</Label><div className="flex gap-2"><input type="color" value={workspaceForm.brandColor} onChange={(e) => setWorkspaceForm((w) => ({ ...w, brandColor: e.target.value }))} className="h-9 w-12 cursor-pointer rounded-md border bg-background p-1" /><Input value={workspaceForm.brandColor} onChange={(e) => setWorkspaceForm((w) => ({ ...w, brandColor: e.target.value }))} /></div></div>
                  <div className="space-y-1.5">
                    <Label>Raw check retention</Label>
                    <Select value={String(workspaceForm.retentionDays)} onValueChange={(value) => setWorkspaceForm((w) => ({ ...w, retentionDays: Number(value) }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{RETENTION_OPTIONS.map((days) => <SelectItem key={days} value={String(days)}>{days} days</SelectItem>)}</SelectContent></Select>
                    <p className="text-[10px] text-muted-foreground">Aggregates and incident history are retained longer than raw checks.</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Private monitoring</Label>
                    <label className="flex items-center gap-3 rounded-md border p-2.5"><Switch checked={workspaceForm.allowPrivateTargets} onCheckedChange={(checked) => setWorkspaceForm((w) => ({ ...w, allowPrivateTargets: checked }))} /><span className="text-xs">Allow private targets (requires a private agent)</span></label>
                  </div>
                  <div className="sm:col-span-2"><Button type="submit" disabled={savingWorkspace}>{savingWorkspace ? <Spinner className="mr-2" /> : null} Save workspace</Button></div>
                </form>
              </CardContent>
            </Card>
            <Card className="mt-4">
              <CardHeader><CardTitle>API documentation</CardTitle><CardDescription>Integrate monitors and incidents into your own tooling with scoped API keys.</CardDescription></CardHeader>
              <CardContent><Button variant="outline" size="sm" asChild><a href="/api/docs" target="_blank"><ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Open API docs</a></Button></CardContent>
            </Card>
          </TabsContent>
        )}

        {canManageWorkspace && (
          <TabsContent value="email">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Email delivery</CardTitle>
                    <CardDescription>Resend credentials for this workspace. They are encrypted at rest and never returned by the API.</CardDescription>
                  </div>
                  <Badge variant={emailData?.email.configured ? "outline" : "muted"} className={emailData?.email.configured ? "border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-400" : ""}>
                    {emailData?.email.configured ? "Configured" : "Not configured"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <form onSubmit={saveEmail} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="resend-key">Resend API key</Label>
                    <Input
                      id="resend-key"
                      type="password"
                      autoComplete="new-password"
                      value={emailForm.resendApiKey}
                      onChange={(event) => setEmailForm((current) => ({ ...current, resendApiKey: event.target.value }))}
                      placeholder={emailData?.email.configured ? "Enter a new key to replace the current one" : "re_..."}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Create a key at resend.com/api-keys. The key belongs only to this workspace and is used by its Resend email channels.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="resend-from">From address</Label>
                    <Input
                      id="resend-from"
                      value={emailForm.resendFromEmail}
                      onChange={(event) => setEmailForm((current) => ({ ...current, resendFromEmail: event.target.value }))}
                      placeholder="PulseWatch Alerts <alerts@yourdomain.com>"
                    />
                    <p className="text-[11px] text-muted-foreground">The domain must be verified in Resend. A channel-level From address overrides this value.</p>
                  </div>
                  {emailData?.email.lastError && (
                    <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{emailData.email.lastError}</div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" disabled={savingEmail}>{savingEmail ? <Spinner className="mr-2" /> : null} Save email settings</Button>
                    {emailData?.email.configured && (
                      <Button type="button" variant="outline" onClick={removeEmailKey} disabled={savingEmail}>Remove key</Button>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>
            <Card className="mt-4">
              <CardHeader><CardTitle>Recipients</CardTitle><CardDescription>Email addresses are configured per alert channel, not here.</CardDescription></CardHeader>
              <CardContent className="text-sm text-muted-foreground">Open <strong>Alert Channels → Email channel → Edit → Recipients</strong> to choose who receives alerts for this workspace.</CardContent>
            </Card>
          </TabsContent>
        )}

        {canManageMembers && (
          <TabsContent value="members" className="space-y-4">
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0"><div><CardTitle>Members</CardTitle><CardDescription>Workspace access is scoped to the roles below.</CardDescription></div><Button size="sm" onClick={() => setInviteOpen(true)}><Plus className="mr-1.5 h-3.5 w-3.5" /> Invite user</Button></CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader><TableRow><TableHead>Member</TableHead><TableHead>Role</TableHead><TableHead>Last sign in</TableHead><TableHead /></TableRow></TableHeader>
                  <TableBody>
                    {(memberData?.members ?? []).map((member) => (
                      <TableRow key={member.id}>
                        <TableCell><div className="flex items-center gap-2.5"><Avatar className="h-7 w-7"><AvatarFallback>{initials(member.name)}</AvatarFallback></Avatar><div><p className="text-xs font-medium">{member.name}{member.userId === user.id ? " (you)" : ""}</p><p className="text-[10px] text-muted-foreground">{member.email}</p></div></div></TableCell>
                        <TableCell>
                          <Select value={member.role} onValueChange={(value) => changeRole(member, value as MemberRole)} disabled={member.role === "owner" && role !== "owner"}>
                            <SelectTrigger className="h-8 w-[125px] text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>{(Object.keys(ROLE_LABELS) as MemberRole[]).map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}</SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{member.lastLoginAt ? formatDateTime(member.lastLoginAt, workspace.timezone) : "Never"}</TableCell>
                        <TableCell className="text-right">{member.userId !== user.id && member.role !== "owner" && <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-red-600" onClick={() => setRemoveTarget(member)}><UserMinus className="h-3.5 w-3.5" /></Button>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Pending invitations</CardTitle></CardHeader>
              <CardContent className="p-0">
                {(inviteData?.invites.filter((i) => i.status === "pending").length ?? 0) === 0 ? (
                  <p className="px-4 py-6 text-center text-sm text-muted-foreground">No pending invitations.</p>
                ) : (
                  <Table>
                    <TableHeader><TableRow><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Expires</TableHead><TableHead /></TableRow></TableHeader>
                    <TableBody>
                      {inviteData?.invites.filter((i) => i.status === "pending").map((invite) => (
                        <TableRow key={invite.id}>
                          <TableCell className="text-xs">{invite.email}</TableCell>
                          <TableCell><Badge variant="outline" className="capitalize">{invite.role}</Badge></TableCell>
                          <TableCell className="text-xs text-muted-foreground">{formatDateTime(invite.expiresAt, workspace.timezone)}</TableCell>
                          <TableCell className="text-right"><Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground hover:text-red-600" onClick={() => revokeInvite(invite.id)}>Revoke</Button></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {canManageKeys && (
          <TabsContent value="api-keys" className="space-y-4">
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0"><div><CardTitle>API keys</CardTitle><CardDescription>Bearer tokens for read-only or read/write API access.</CardDescription></div><Button size="sm" onClick={() => { setRawKey(null); setKeyOpen(true); }}><Plus className="mr-1.5 h-3.5 w-3.5" /> Create key</Button></CardHeader>
              <CardContent className="p-0">
                {(keyData?.keys.filter((k) => !k.revokedAt).length ?? 0) === 0 ? (
                  <p className="px-4 py-6 text-center text-sm text-muted-foreground">No active API keys.</p>
                ) : (
                  <Table>
                    <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Key</TableHead><TableHead>Scopes</TableHead><TableHead>Last used</TableHead><TableHead>Expires</TableHead><TableHead /></TableRow></TableHeader>
                    <TableBody>
                      {keyData?.keys.filter((k) => !k.revokedAt).map((key) => (
                        <TableRow key={key.id}>
                          <TableCell className="text-xs font-medium">{key.name}</TableCell>
                          <TableCell><code className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{key.keyPrefix}…</code></TableCell>
                          <TableCell><div className="flex gap-1">{key.scopes.map((scope) => <Badge key={scope} variant="outline" className="text-[9px]">{scope}</Badge>)}</div></TableCell>
                          <TableCell className="text-xs text-muted-foreground">{key.lastUsedAt ? formatDateTime(key.lastUsedAt, workspace.timezone) : "Never"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{key.expiresAt ? formatDateTime(key.expiresAt, workspace.timezone) : "Never"}</TableCell>
                          <TableCell className="text-right"><Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground hover:text-red-600" onClick={() => setRevokeKey(key)}>Revoke</Button></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>API quickstart</CardTitle></CardHeader>
              <CardContent>
                <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-[11px]">{`curl -H "Authorization: Bearer pw_live_…" \\\n  ${typeof window !== "undefined" ? window.location.origin : ""}/api/v1/monitors`}</pre>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        <TabsContent value="health" className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Server className="h-3.5 w-3.5" /> Database</div><p className="mt-2 text-lg font-semibold capitalize">{health?.database ?? "Checking…"}</p></CardContent></Card>
            <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Activity className="h-3.5 w-3.5" /> Workers online</div><p className="mt-2 text-lg font-semibold">{health?.workers.length ?? 0}</p></CardContent></Card>
            <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Overall</div><p className={cn("mt-2 text-lg font-semibold capitalize", health?.status === "healthy" ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")}>{health?.status ?? "Checking…"}</p></CardContent></Card>
          </div>
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0"><div><CardTitle>Monitoring workers</CardTitle><CardDescription>Heartbeats update every 10 seconds.</CardDescription></div><Button variant="outline" size="sm" onClick={() => mutateHealth()}><RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Refresh</Button></CardHeader>
            <CardContent className="p-0">
              {(health?.workers.length ?? 0) === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">No worker heartbeat in the last 2 minutes. Start the worker service.</div>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Worker</TableHead><TableHead>Kind</TableHead><TableHead>Status</TableHead><TableHead>Jobs</TableHead><TableHead>Last seen</TableHead><TableHead>Version</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {health?.workers.map((worker) => (
                      <TableRow key={worker.workerId}>
                        <TableCell className="max-w-[260px] truncate text-xs font-mono">{worker.workerId}</TableCell>
                        <TableCell className="text-xs">{worker.kind}</TableCell>
                        <TableCell><Badge variant="outline" className="border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-400">{worker.status}</Badge></TableCell>
                        <TableCell className="text-xs tabular-nums">{worker.jobsProcessed}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{formatDateTime(worker.lastSeenAt, workspace.timezone)}</TableCell>
                        <TableCell className="text-xs">{worker.version}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Queue</CardTitle><CardDescription>Durable PostgreSQL-backed job queue.</CardDescription></CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[["Queued", health?.queue.queued ?? 0], ["Running", health?.queue.running ?? 0], ["Failed", health?.queue.failed ?? 0], ["Oldest wait", health?.queue.oldestQueuedSeconds !== null && health?.queue.oldestQueuedSeconds !== undefined ? `${health.queue.oldestQueuedSeconds}s` : "—"]].map(([label, value]) => (
                <div key={String(label)} className="rounded-md border p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={inviteOpen} onOpenChange={(open) => { setInviteOpen(open); if (!open) { setInviteLink(null); setInviteEmailSent(false); } }}>
        <DialogContent>
          {inviteLink ? (
            <>
              <DialogHeader><DialogTitle>Invitation ready</DialogTitle><DialogDescription>Share this link with the invited person. It expires in 7 days.</DialogDescription></DialogHeader>
              <div className="mt-4 space-y-3">
                <div className="flex gap-2"><Input readOnly value={inviteLink} className="font-mono text-xs" /><Button variant="outline" size="icon" onClick={() => { navigator.clipboard?.writeText(inviteLink); toast.success("Copied"); }}><Copy className="h-4 w-4" /></Button></div>
                <p className="text-xs text-muted-foreground">{inviteEmailSent ? "An email was also sent." : "SMTP is not configured, so share the link manually."}</p>
              </div>
              <DialogFooter className="mt-4"><Button onClick={() => setInviteOpen(false)}>Done</Button></DialogFooter>
            </>
          ) : (
            <form onSubmit={sendInvite}>
              <DialogHeader><DialogTitle>Invite a teammate</DialogTitle><DialogDescription>They will join the current workspace with the role you choose.</DialogDescription></DialogHeader>
              <div className="mt-4 space-y-3">
                <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="teammate@example.com" required /></div>
                <div className="space-y-1.5"><Label>Role</Label><Select value={inviteRole} onValueChange={(value) => setInviteRole(value as typeof inviteRole)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{(['admin', 'operator', 'viewer'] as const).map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]} — {ROLE_DESCRIPTIONS[r]}</SelectItem>)}</SelectContent></Select></div>
              </div>
              <DialogFooter className="mt-5"><Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button><Button type="submit" disabled={inviting}>{inviting ? "Creating…" : "Create invitation"}</Button></DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={keyOpen} onOpenChange={(open) => { setKeyOpen(open); if (!open) { setRawKey(null); setKeyScopes(["read"]); } }}>
        <DialogContent>
          {rawKey ? (
            <>
              <DialogHeader><DialogTitle>API key created</DialogTitle><DialogDescription>Copy it now. The full key is never shown again.</DialogDescription></DialogHeader>
              <div className="mt-4 flex gap-2"><Input readOnly value={rawKey} className="font-mono text-xs" /><Button variant="outline" size="icon" onClick={() => { navigator.clipboard?.writeText(rawKey); toast.success("Copied"); }}><Copy className="h-4 w-4" /></Button></div>
              <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">Store this key in a secret manager. Anyone with it can access the API scopes you selected.</div>
              <DialogFooter className="mt-4"><Button onClick={() => setKeyOpen(false)}>Done</Button></DialogFooter>
            </>
          ) : (
            <form onSubmit={createKey}>
              <DialogHeader><DialogTitle>Create API key</DialogTitle><DialogDescription>Keys are hashed at rest and scoped to this workspace.</DialogDescription></DialogHeader>
              <div className="mt-4 space-y-3">
                <div className="space-y-1.5"><Label>Name</Label><Input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="CI deploy check" required /></div>
                <div className="space-y-1.5"><Label>Scopes</Label><div className="flex gap-4"><label className="flex items-center gap-2 text-sm"><Checkbox checked={keyScopes.includes("read")} onCheckedChange={() => setKeyScopes((s) => s.includes("read") ? s.filter((x) => x !== "read") : [...s, "read"])} /> Read</label><label className="flex items-center gap-2 text-sm"><Checkbox checked={keyScopes.includes("write")} onCheckedChange={() => setKeyScopes((s) => s.includes("write") ? s.filter((x) => x !== "write") : [...s, "write"])} /> Write</label></div></div>
                <div className="space-y-1.5"><Label>Expires (optional)</Label><Input type="date" value={keyExpiry} onChange={(e) => setKeyExpiry(e.target.value)} /></div>
              </div>
              <DialogFooter className="mt-5"><Button type="button" variant="outline" onClick={() => setKeyOpen(false)}>Cancel</Button><Button type="submit" disabled={creatingKey}>{creatingKey ? "Creating…" : "Create key"}</Button></DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={Boolean(removeTarget)} onOpenChange={(open) => !open && setRemoveTarget(null)} title={`Remove ${removeTarget?.name ?? "member"}?`} description="They immediately lose access to this workspace. Their audit history remains." confirmLabel="Remove member" destructive loading={removing} onConfirm={removeMember} />
      <ConfirmDialog open={Boolean(revokeKey)} onOpenChange={(open) => !open && setRevokeKey(null)} title={`Revoke ${revokeKey?.name ?? "API key"}?`} description="Requests using this key will fail immediately. This cannot be undone." confirmLabel="Revoke key" destructive loading={revoking} onConfirm={doRevokeKey} />
    </div>
  );
}

function PrefRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="flex items-center justify-between gap-3 text-sm"><span>{label}</span><Switch checked={checked} onCheckedChange={onChange} /></label>;
}
