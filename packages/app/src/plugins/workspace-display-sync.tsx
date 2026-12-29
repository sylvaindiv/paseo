import { callPluginRpc } from "@getpaseo/plugin/client/host";
import { useEffect } from "react";
import { AppState } from "react-native";
import {
  readWorkspaceDisplay,
  type WorkspaceDisplay,
} from "../../../../plugins/project-bubbles/shared/contracts";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { usePluginInstallations } from "./registry";

const stores = [
  useSidebarCollapsedSectionsStore,
  useSidebarOrderStore,
  useSidebarViewStore,
  useWorkspaceLayoutStore,
];

export function applyWorkspaceDisplay(serverId: string, display: WorkspaceDisplay) {
  useSidebarViewStore.setState({ hiddenProjectKeys: display.hiddenProjectKeys });
  useSidebarOrderStore.setState({
    projectOrder: display.projectOrder,
    pinnedWorkspaceOrder: display.pinnedWorkspaceOrder,
    workspaceOrderByProject: display.workspaceOrderByProject,
  });
  useSidebarCollapsedSectionsStore.setState({
    collapsedProjectKeys: new Set(display.collapsedProjectKeys),
    collapsedWorkspaceGroupKeys: new Set(display.collapsedWorkspaceGroupKeys),
    collapsedPinned: display.collapsedPinned,
  });

  const layout = useWorkspaceLayoutStore.getState();
  const prefix = `${serverId}:`;
  const workspaceKeys = new Set([
    ...Object.keys(display.conversationsByWorkspace),
    ...Object.keys(layout.layoutByWorkspace),
  ]);
  for (const workspaceKey of workspaceKeys) {
    if (!workspaceKey.startsWith(prefix)) continue;
    const shared = new Set(display.conversationsByWorkspace[workspaceKey]);
    const open = new Set<string>();
    for (const tab of layout.getWorkspaceTabs(workspaceKey)) {
      if (tab.target.kind !== "agent") continue;
      open.add(tab.target.agentId);
      if (
        !shared.has(tab.target.agentId) &&
        tab.state !== null &&
        typeof tab.state === "object" &&
        !Array.isArray(tab.state) &&
        tab.state.sharedDesktopTab === true
      ) {
        layout.closeTab(workspaceKey, tab.tabId);
      }
    }
    for (const agentId of shared) {
      if (open.has(agentId)) continue;
      layout.openTab({
        workspaceKey,
        target: { kind: "agent", agentId },
        intent: "background",
        state: { sharedDesktopTab: true },
      });
    }
  }
}

export function WorkspaceDisplaySync() {
  const [desktop] = usePluginInstallations("project-bubbles");
  useEffect(() => {
    if (!desktop) return;
    const { invoke, serverId } = desktop;
    let active = true;
    let busy = false;
    let timer: ReturnType<typeof setTimeout>;
    let applied: string | undefined;

    async function refresh() {
      if (busy || !active || AppState.currentState === "background") return;
      busy = true;
      let delay = 2000;
      try {
        if (!stores.every((store) => store.persist.hasHydrated())) return;
        const display = await callPluginRpc(readWorkspaceDisplay, invoke, {});
        if (!active || !display) return;
        const serialized = JSON.stringify(display);
        if (serialized !== applied) {
          applyWorkspaceDisplay(serverId, display);
          applied = serialized;
        }
      } catch {
        // The plugin may be reloading or the phone may be between connections.
        delay = 10000;
      } finally {
        busy = false;
        if (active) timer = setTimeout(() => void refresh(), delay);
      }
    }

    const subscription = AppState.addEventListener("change", (state) => {
      clearTimeout(timer);
      if (state === "active") void refresh();
    });
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [desktop]);
  return null;
}
