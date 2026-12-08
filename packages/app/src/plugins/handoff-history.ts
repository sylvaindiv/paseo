import { useEffect } from "react";
import { useFetchQuery } from "@/data/query";
import { z } from "zod";
import {
  useWorkspaceLayoutStore,
  useWorkspaceLayoutStoreHydrated,
} from "@/stores/workspace-layout-store";
import { useInstalledPlugin } from "./registry";

const historySchema = z.object({
  plans: z.array(z.object({ agentId: z.string(), planId: z.string() })),
});

export function useHandoffHistory(serverId: string | null, workspaceId: string | null) {
  const plugin = useInstalledPlugin(serverId ?? "", "paseo-workflow");
  const hydrated = useWorkspaceLayoutStoreHydrated();
  const { data } = useFetchQuery(
    {
      queryKey: ["confirmed-workflow-handoffs", serverId, workspaceId],
      enabled: Boolean(plugin && workspaceId && hydrated),
      dataShape: "value",
      staleTimeMs: 30_000,
      queryFn: async () => {
        if (!plugin || !workspaceId) throw new Error("Workflow plugin is unavailable.");
        return historySchema.parse(
          await plugin.invoke("workflow.handoff.list_confirmed.request", { workspaceId }),
        ).plans;
      },
    },
    plugin?.queryClient,
  );
  useEffect(() => {
    if (!data || !serverId || !workspaceId || !hydrated) return;
    const workspaceKey = `${serverId}:${workspaceId}`;
    const store = useWorkspaceLayoutStore.getState();
    for (const { agentId, planId } of data) {
      if (!store.recordAgentHandoff(workspaceKey, agentId, planId)) continue;
      for (const { target, tabId } of store.getWorkspaceTabs(workspaceKey)) {
        if (target.kind === "agent" && target.agentId === agentId)
          store.closeTab(workspaceKey, tabId);
      }
    }
  }, [data, hydrated, serverId, workspaceId]);
}
