"use client";

import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="page-container flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border bg-muted/40">
        <AlertTriangle className="h-5 w-5 text-amber-500" />
      </div>
      <h1 className="mt-4 text-lg font-semibold">Something went wrong</h1>
      <p className="mt-1 max-w-md text-sm text-muted-foreground">
        The page could not be loaded. This is likely temporary — retry, or check the health endpoint if it persists.
      </p>
      <div className="mt-5 flex gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button variant="outline" onClick={() => (window.location.href = "/api/health")}>
          Check system health
        </Button>
      </div>
    </div>
  );
}
