import { useCallback, useEffect, useState } from "react";
import { getHostProjectId, type HostProjectListItem } from "@/projects/host-project-model";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useActiveProjectWorktrees } from "@/stores/session-store-hooks";

export function useLauncherWorktrees(serverId: string | null, project: HostProjectListItem | null) {
  const projectId = serverId && project ? getHostProjectId(project, serverId) : null;
  useEffect(() => {
    if (serverId) return getHostRuntimeStore().acquireDirectoryDemand(serverId);
  }, [serverId]);

  const [selection, setSelection] = useState<{
    serverId: string | null;
    projectId: string | null;
    workspaceId: string;
  } | null>(null);
  const worktrees = useActiveProjectWorktrees(serverId, projectId);
  const selected =
    selection && selection.serverId === serverId && selection.projectId === projectId
      ? worktrees.find((workspace) => workspace.id === selection.workspaceId)
      : undefined;

  const select = useCallback(
    (id: string) => {
      const workspace = worktrees.find((entry) => entry.id === id);
      setSelection(workspace ? { serverId, projectId, workspaceId: workspace.id } : null);
    },
    [serverId, projectId, worktrees],
  );

  return { worktrees, selected, select };
}
