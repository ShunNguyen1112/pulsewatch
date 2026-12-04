"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { apiFetch, errorMessage } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/shared";

export function RegisterForm({
  invite,
}: {
  invite?: { token: string; email: string; workspaceName: string };
} = {}) {
  const router = useRouter();
  const [values, setValues] = useState({
    name: "",
    workspaceName: invite?.workspaceName ?? "",
    email: invite?.email ?? "",
    password: "",
    confirm: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  function update(key: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setDetails([]);
    if (values.password !== values.confirm) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    try {
      await apiFetch("/api/auth/register", {
        method: "POST",
        json: {
          name: values.name,
          email: values.email,
          password: values.password,
          workspaceName: values.workspaceName || undefined,
          inviteToken: invite?.token,
        },
      });
      const result = await signIn("credentials", {
        email: values.email,
        password: values.password,
        redirect: false,
      });
      if (result?.error) {
        router.push("/login?registered=1");
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      if (err && typeof err === "object" && "details" in err && Array.isArray((err as { details: unknown }).details)) {
        setDetails(
          ((err as { details: Array<{ message?: string }> }).details ?? []).map((d) => d.message ?? "").filter(Boolean),
        );
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-7 space-y-4">
      <div className={invite ? "" : "grid gap-4 sm:grid-cols-2"}>
        <div className="space-y-1.5">
          <Label htmlFor="name">Your name</Label>
          <Input
            id="name"
            value={values.name}
            onChange={(e) => update("name", e.target.value)}
            placeholder="Alex Morgan"
            autoComplete="name"
            required
          />
        </div>
        {!invite && (
          <div className="space-y-1.5">
            <Label htmlFor="workspaceName">Workspace</Label>
            <Input
              id="workspaceName"
              value={values.workspaceName}
              onChange={(e) => update("workspaceName", e.target.value)}
              placeholder="Acme Operations"
              autoComplete="organization"
            />
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="email">Work email</Label>
        <Input
          id="email"
          type="email"
          value={values.email}
          onChange={(e) => update("email", e.target.value)}
          placeholder="you@company.com"
          autoComplete="email"
          required
          readOnly={Boolean(invite)}
          className={invite ? "bg-muted/40" : undefined}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          value={values.password}
          onChange={(e) => update("password", e.target.value)}
          autoComplete="new-password"
          minLength={10}
          required
        />
        <p className="text-[11px] text-muted-foreground">At least 10 characters, with upper, lower and a number.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="confirm">Confirm password</Label>
        <Input
          id="confirm"
          type="password"
          value={values.confirm}
          onChange={(e) => update("confirm", e.target.value)}
          autoComplete="new-password"
          required
        />
      </div>
      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
          <p>{error}</p>
          {details.length > 0 && (
            <ul className="mt-1 list-disc pl-4 text-xs">
              {details.map((detail) => (
                <li key={detail}>{detail}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Button type="submit" className="w-full" disabled={loading}>
        {loading ? <Spinner className="mr-2" /> : null}
        {loading ? "Creating workspace…" : "Create account"}
      </Button>
    </form>
  );
}
