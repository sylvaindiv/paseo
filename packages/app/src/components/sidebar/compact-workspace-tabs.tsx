import { useHandoffHistory } from "@/plugins/handoff-history";
import { Plus } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import type { SidebarWorkspacePlacement } from "@/hooks/use-sidebar-workspaces-list";
import {
  WorkspaceTabOptionRow,
  WorkspaceTabPresentationResolver,
} from "@/screens/workspace/workspace-tab-presentation";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { useSessionStore } from "@/stores/session-store";
import {
  collectAllTabs,
  findPaneById,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { deriveWorkspaceAgentVisibility } from "@/workspace-tabs/agent-visibility";
import {
  isCompactWorkspaceTabVisible,
  type WorkspaceTab,
  type WorkspaceTabTarget,
} from "@/workspace-tabs/model";

export function CompactWorkspaceTabs({
  workspace,
  selected,
  onWorkspacePress,
}: {
  workspace: SidebarWorkspacePlacement;
  selected: boolean;
  onWorkspacePress?: () => void;
}) {
  const { t } = useTranslation();
  const { serverId, workspaceId, workspaceKey } = workspace;
  useHandoffHistory(serverId, workspaceId);
  const layout = useWorkspaceLayoutStore((state) => state.layoutByWorkspace[workspaceKey]);
  const hiddenAgents = useWorkspaceLayoutStore(
    (state) => state.hiddenAgentIdsByWorkspace[workspaceKey],
  );
  const agents = useSessionStore((state) => state.sessions[serverId]?.agents);
  const agentDetails = useSessionStore((state) => state.sessions[serverId]?.agentDetails);
  const tabs = useMemo(() => {
    const savedTabs = layout ? collectAllTabs(layout.root) : [];
    const visibleTabs = savedTabs.filter(({ target }) => {
      if (!isCompactWorkspaceTabVisible(target.kind)) return false;
      if (target.kind !== "agent") return true;
      const agent = agents?.get(target.agentId) ?? agentDetails?.get(target.agentId);
      return !hiddenAgents?.has(target.agentId) && !agent?.archivedAt;
    });
    const { autoOpenAgentIds } = deriveWorkspaceAgentVisibility({
      sessionAgents: agents,
      agentDetails,
      workspaceId,
    });
    for (const { target } of visibleTabs) {
      if (target.kind === "agent") autoOpenAgentIds.delete(target.agentId);
    }
    for (const agentId of autoOpenAgentIds) {
      if (hiddenAgents?.has(agentId)) continue;
      visibleTabs.push({
        tabId: `agent:${agentId}`,
        createdAt: agents?.get(agentId)?.createdAt.getTime() ?? 0,
        target: { kind: "agent", agentId },
      });
    }
    return visibleTabs;
  }, [agentDetails, agents, hiddenAgents, layout, workspaceId]);

  const focusedPaneId = layout?.focusedPaneId;
  const focusedTabId =
    layout && focusedPaneId ? findPaneById(layout.root, focusedPaneId)?.focusedTabId : null;

  const openTab = useCallback(
    (target: WorkspaceTabTarget) => {
      onWorkspacePress?.();
      navigateToWorkspace({ serverId, workspaceId, target });
    },
    [onWorkspacePress, serverId, workspaceId],
  );
  const createAgent = useCallback(() => openTab({ kind: "draft", draftId: "new" }), [openTab]);

  return (
    <View style={styles.tabList} testID={`sidebar-workspace-tabs-${workspaceKey}`}>
      <DropdownMenu pressDrag={false}>
        {tabs.map((tab) => (
          <CompactWorkspaceTabRow
            key={tab.tabId}
            tab={tab}
            selected={selected && tab.tabId === focusedTabId}
            workspace={workspace}
            onOpen={openTab}
          />
        ))}
      </DropdownMenu>
      <Button
        variant="ghost"
        leftIcon={Plus}
        style={styles.newTab}
        onPress={createAgent}
        testID={`sidebar-workspace-new-tab-${workspaceKey}`}
      >
        {t("workspace.tabs.actions.newTab")}
      </Button>
    </View>
  );
}

function CompactWorkspaceTabRow({
  tab,
  selected,
  workspace: { serverId, workspaceId, workspaceKind },
  onOpen,
}: {
  tab: WorkspaceTab;
  selected: boolean;
  workspace: SidebarWorkspacePlacement;
  onOpen: (target: WorkspaceTabTarget) => void;
}) {
  const press = useCallback(() => onOpen(tab.target), [onOpen, tab.target]);
  const descriptor = useMemo(
    () => ({
      key: tab.tabId,
      tabId: tab.tabId,
      kind: tab.target.kind,
      target: tab.target,
      state: tab.state,
    }),
    [tab],
  );

  return (
    <WorkspaceTabPresentationResolver
      tab={descriptor}
      serverId={serverId}
      workspaceId={workspaceId}
    >
      {(presentation) => (
        <WorkspaceTabOptionRow
          presentation={presentation}
          selected={selected}
          onPress={press}
          testID={`sidebar-workspace-tab-${tab.tabId}`}
          showSelectedCheck={false}
          statusIndicatorWorkspaceKind={
            descriptor.kind === "agent" || descriptor.kind === "draft" ? workspaceKind : undefined
          }
        />
      )}
    </WorkspaceTabPresentationResolver>
  );
}

const styles = StyleSheet.create((theme) => ({
  tabList: {
    marginLeft: theme.spacing[6],
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
  },
  newTab: { minHeight: 44, alignSelf: "flex-start", marginLeft: theme.spacing[2] },
}));
