import { useHandoffHistory } from "@/plugins/handoff-history";
import { Plus } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { WorkspaceStatusIndicator } from "@/components/sidebar/sidebar-workspace-row-content";
import { getStatusBucketLabel, type StatusBucket } from "@/hooks/sidebar-status-view-model";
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
import { getWorkspaceAgentStatusBucket } from "@/utils/workspace-agent-activity";
import { deriveWorkspaceAgentVisibility } from "@/workspace-tabs/agent-visibility";
import {
  isCompactWorkspaceTabVisible,
  type WorkspaceTab,
  type WorkspaceTabTarget,
} from "@/workspace-tabs/model";

function useSidebarWorkspaceTabs({
  serverId,
  workspaceId,
  workspaceKey,
}: SidebarWorkspacePlacement) {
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

  return { tabs, focusedTabId, agents, agentDetails };
}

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
  const { tabs, focusedTabId } = useSidebarWorkspaceTabs(workspace);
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

export function SidebarWorkspaceConversations({
  workspace,
  inProjectCard,
  selected,
}: {
  workspace: SidebarWorkspacePlacement;
  inProjectCard: boolean;
  selected: boolean;
}) {
  const { workspaceId, workspaceKey } = workspace;
  const { tabs, focusedTabId, agents, agentDetails } = useSidebarWorkspaceTabs(workspace);
  const focusedTarget = selected ? tabs.find((tab) => tab.tabId === focusedTabId)?.target : null;
  const focusedAgentId = focusedTarget?.kind === "agent" ? focusedTarget.agentId : null;
  const conversations = new Map<
    string,
    { tab: WorkspaceTab; status: StatusBucket; unread: boolean }
  >();

  for (const tab of tabs) {
    const { target } = tab;
    if (target.kind !== "agent" || conversations.has(target.agentId)) continue;
    const agent = agents?.get(target.agentId) ?? agentDetails?.get(target.agentId);
    if (!agent || agent.workspaceId !== workspaceId) continue;
    const status = getWorkspaceAgentStatusBucket(agent);
    const unread = status === "needs_input" || agent.requiresAttention === true;
    if (status === "running" || unread || target.agentId === focusedAgentId) {
      conversations.set(target.agentId, { tab, status, unread });
    }
  }

  if (conversations.size === 0) return null;

  return (
    <View
      style={[styles.conversations, inProjectCard && styles.conversationsInProject]}
      testID={`sidebar-workspace-conversations-${workspaceKey}`}
    >
      {Array.from(conversations, ([agentId, { tab, status, unread }]) => (
        <SidebarConversationRow
          key={agentId}
          agentId={agentId}
          tab={tab}
          status={status}
          unread={unread}
          workspace={workspace}
          selected={focusedAgentId === agentId}
        />
      ))}
    </View>
  );
}

function SidebarConversationRow({
  agentId,
  tab,
  status,
  unread,
  workspace: { serverId, workspaceId, workspaceKind },
  selected,
}: {
  agentId: string;
  tab: WorkspaceTab;
  status: StatusBucket;
  unread: boolean;
  workspace: SidebarWorkspacePlacement;
  selected: boolean;
}) {
  const { t } = useTranslation();
  const descriptor = useMemo(
    () => ({ key: tab.tabId, tabId: tab.tabId, kind: tab.target.kind, target: tab.target }),
    [tab],
  );
  const open = useCallback(
    () => navigateToWorkspace({ serverId, workspaceId, target: tab.target }),
    [serverId, workspaceId, tab.target],
  );
  const rowStyle = useCallback(
    ({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.conversation,
      hovered && styles.conversationHovered,
      selected && styles.conversationSelected,
      pressed && styles.conversationPressed,
    ],
    [selected],
  );

  return (
    <WorkspaceTabPresentationResolver
      tab={descriptor}
      serverId={serverId}
      workspaceId={workspaceId}
    >
      {(presentation) => {
        const label =
          presentation.titleState === "loading" ? t("workspace.tabs.loading") : presentation.label;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${getStatusBucketLabel(status, t)}`}
            aria-selected={selected}
            testID={`sidebar-agent-row-${agentId}`}
            onPress={open}
            style={rowStyle}
          >
            <WorkspaceStatusIndicator bucket={status} workspaceKind={workspaceKind} />
            <Text
              numberOfLines={1}
              style={[
                styles.conversationLabel,
                unread && status !== "running" && styles.conversationLabelUnread,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      }}
    </WorkspaceTabPresentationResolver>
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
  conversations: {
    marginLeft: 10,
    marginTop: 2,
    paddingLeft: 8,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.borderAccent,
  },
  conversationsInProject: {
    marginLeft: theme.spacing[1.5] + 10,
    marginRight: theme.spacing[1.5],
  },
  conversation: {
    height: 32,
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  conversationHovered: { backgroundColor: theme.colors.surfaceSidebarHover },
  conversationSelected: { backgroundColor: theme.colors.surfaceSidebarSelected },
  conversationPressed: { backgroundColor: theme.colors.surface2 },
  conversationLabel: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  conversationLabelUnread: { fontWeight: theme.fontWeight.bold },
}));
