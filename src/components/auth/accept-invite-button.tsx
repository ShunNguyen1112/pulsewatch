"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, errorMessage } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/shared";

export function AcceptInviteButton({ token }: { token: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button
        onClick={async () => {
          setLoading(true);
          setError(null);
          try {
            const result = await apiFetch<{ workspaceId: string }>("/api/invites/accept", {
              method: "POST",
              json: { token },
            });
            await apiFetch("/api/workspaces/switch", {
              method: "POST",
              json: { workspaceId: result.workspaceId },
            });
            router.push("/dashboard");
            router.refresh();
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setLoading(false);
          }
        }}
        disabled={loading}
      >
        {loading ? <Spinner className="mr-2" /> : null}
        {loading ? "Joining…" : "Accept invitation"}
      </Button>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}
