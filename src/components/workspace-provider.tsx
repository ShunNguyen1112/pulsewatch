"use client";

import { createContext, useContext } from "react";
import type { MemberRole } from "@/db/schema";

export type SessionWorkspace = {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  brandColor: string;
  role: MemberRole;
};

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  timezone: string;
};

type WorkspaceContextValue = {
  user: SessionUser;
  workspace: SessionWorkspace;
  workspaces: SessionWorkspace[];
  role: MemberRole;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  value,
  children,
}: {
  value: WorkspaceContextValue;
  children: React.ReactNode;
}) {
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return context;
}
