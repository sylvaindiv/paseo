import { useCallback, useMemo, type ReactNode } from "react";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { FileDiff, Files } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { RetainedPanel } from "@/components/retained-panel";
import { ExplorerTerminalDock } from "@/screens/workspace/explorer-terminal-dock";
import { TitlebarDragRegion } from "@/components/desktop/titlebar-drag-region";
import { WorkspacePanelHost } from "@/screens/workspace/workspace-panel-host";
import { deriveWorkspacePaneState } from "@/screens/workspace/workspace-pane-state";
import type { Theme } from "@/styles/theme";
import type { WorkspacePaneContentModel } from "@/screens/workspace/workspace-pane-content";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import type { SplitPane } from "@/stores/workspace-layout-store";
import type { WorkspaceTab } from "@/workspace-tabs/model";
import { WindowChromeRegion, WindowChromeSafeArea } from "@/utils/desktop-window";
import type { WorkspaceFileOpenRequest } from "@/workspace/file-open";

const FilesIcon = withUnistyles(Files);
const ChangesIcon = withUnistyles(FileDiff);

interface ExplorerSidebarDockProps {
  workspaceKey: string;
  pane: SplitPane;
  uiTabs: WorkspaceTab[];
  normalizedServerId: string;
  normalizedWorkspaceId: string;
  isWorkspaceFocused: boolean;
  onSelectTab: (paneId: string, tabId: string) => void;
  buildPaneContentModel: (input: {
    paneId: string;
    tab: WorkspaceTabDescriptor;
  }) => WorkspacePaneContentModel;
  headerAction?: ReactNode;
  onOpenWorkspaceFile: (request: WorkspaceFileOpenRequest) => void;
}

/** A dock shell over the shared panel host. It owns no workspace-pane capabilities. */
export function ExplorerSidebarDock({
  workspaceKey,
  pane,
  uiTabs,
  normalizedServerId,
  normalizedWorkspaceId,
  isWorkspaceFocused,
  onSelectTab,
  buildPaneContentModel,
  headerAction,
  onOpenWorkspaceFile,
}: ExplorerSidebarDockProps) {
  const paneState = useMemo(() => deriveWorkspacePaneState({ pane, tabs: uiTabs }), [pane, uiTabs]);
  const tabs = useMemo(() => paneState.tabs.map((tab) => tab.descriptor), [paneState.tabs]);
  const activeTabId = paneState.activeTabId;
  const handleSelectTab = useCallback(
    (tabId: string) => onSelectTab(pane.id, tabId),
    [onSelectTab, pane.id],
  );
  return (
    <RetainedPanel active>
      <WindowChromeRegion corners="top-right">
        <View style={styles.dock} testID="workspace-explorer-sidebar">
          <WindowChromeSafeArea placement="inline" style={styles.tabRail}>
            <TitlebarDragRegion />
            <View testID="workspace-tabs-row" style={styles.tabRow}>
              {tabs.map((tab) => (
                <ExplorerNavigationTab
                  key={tab.tabId}
                  tab={tab}
                  selected={tab.tabId === activeTabId}
                  onSelect={handleSelectTab}
                />
              ))}
            </View>
            {headerAction ? <View style={styles.headerAction}>{headerAction}</View> : null}
            <View pointerEvents="none" style={styles.tabRailDivider} />
          </WindowChromeSafeArea>
          <View style={styles.content}>
            <ExplorerTerminalDock
              workspaceKey={workspaceKey}
              serverId={normalizedServerId}
              workspaceId={normalizedWorkspaceId}
              isWorkspaceFocused={isWorkspaceFocused}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
            >
              <WorkspacePanelHost
                paneId={pane.id}
                tabs={tabs}
                activeTabId={activeTabId}
                normalizedServerId={normalizedServerId}
                normalizedWorkspaceId={normalizedWorkspaceId}
                isWorkspaceFocused={isWorkspaceFocused}
                isPaneFocused
                transparentSurface
                buildPaneContentModel={buildPaneContentModel}
              />
            </ExplorerTerminalDock>
          </View>
        </View>
      </WindowChromeRegion>
    </RetainedPanel>
  );
}

const foreground = (theme: Theme) => ({ color: theme.colors.foreground });
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function ExplorerNavigationTab({
  tab,
  selected,
  onSelect,
}: {
  tab: WorkspaceTabDescriptor;
  selected: boolean;
  onSelect: (tabId: string) => void;
}) {
  const { t } = useTranslation();
  const isFiles = tab.kind === "files";
  const Icon = isFiles ? FilesIcon : ChangesIcon;
  const accessibilityState = useMemo(() => ({ selected }), [selected]);
  const onPress = useCallback(() => onSelect(tab.tabId), [onSelect, tab.tabId]);
  const style = useCallback(
    ({ hovered }: PressableStateCallbackType) => [
      styles.tab,
      (hovered || selected) && styles.selectedTab,
    ],
    [selected],
  );
  const labelStyle = useMemo(() => [styles.tabLabel, selected && styles.selectedLabel], [selected]);
  return (
    <Pressable
      testID={`workspace-tab-${tab.kind}`}
      accessibilityRole="tab"
      aria-selected={selected}
      accessibilityState={accessibilityState}
      onPress={onPress}
      style={style}
    >
      <Icon size={14} uniProps={selected ? foreground : muted} />
      <Text numberOfLines={1} style={labelStyle}>
        {isFiles ? t("panels.files.label") : t("panels.diff.changesLabel")}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  dock: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: theme.colors.surfaceWorkspaceFrame,
  },
  tabRail: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    backgroundColor: theme.colors.surfaceWorkspaceFrame,
  },
  tabRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[1],
    height: theme.workspaceTabs.dockRailHeight,
  },
  tab: {
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 0,
    height: theme.workspaceTabs.dockTabHeight,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[1],
    borderRadius: theme.workspaceTabs.radius,
  },
  selectedTab: { backgroundColor: theme.workspaceTabs.dockSelected },
  tabLabel: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  selectedLabel: { color: theme.colors.foreground },
  headerAction: {
    marginRight: theme.spacing[1],
  },
  tabRailDivider: {
    position: "absolute",
    right: 0,
    bottom: 0,
    left: 0,
    height: theme.workspaceFrame.dividerWidth,
    backgroundColor: theme.colors.border,
  },
  content: {
    flex: 1,
    minHeight: 0,
    backgroundColor: theme.colors.surfaceWorkspaceFrame,
  },
}));
