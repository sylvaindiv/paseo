import {
  ArrowLeft,
  ChevronRight,
  FileDiff,
  FolderOpen,
  Globe,
  History,
  Layers,
  Play,
  Plus,
} from "lucide-react-native";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";

import { withUnistyles } from "react-native-unistyles";
import type { WorkspaceScriptPayload } from "@getpaseo/protocol/messages";

import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/dropdown-menu";
import { getIsElectron, isWeb } from "@/constants/platform";
import { WorkspaceActions } from "@/git/workspace-actions";
import { useHostRuntimeSnapshot } from "@/runtime/host-runtime";
import { usePanelStore } from "@/stores/panel-store";
import { openServiceUrl } from "@/utils/open-service-url";
import { resolveWorkspaceBrowserLinks } from "@/utils/workspace-script-links";
import { useWorkspaceServiceRoutePreferencesStore } from "@/workspace-service-routes/store";
import type { Theme } from "@/styles/theme";
import { NewTabLauncherProvider, type NewTabLauncher } from "@/workspace-tabs/launcher";
import { WorkspaceNewTabMenuItems } from "./workspace-new-tab-menu";
import { WorkspaceHistoryItems } from "./workspace-history-menu";
import { WorkspaceScriptsButton } from "./workspace-scripts-button";
import { MobileTabMenuItems, type MobileTabActionMenu } from "./workspace-tab-trailing-accessory";
import type { WorkspaceTabDescriptor } from "./workspace-tabs-types";

const ThemedLayers = withUnistyles(Layers);
const ThemedHistory = withUnistyles(History);
const ThemedFolder = withUnistyles(FolderOpen);
const ThemedFileDiff = withUnistyles(FileDiff);
const ThemedGlobe = withUnistyles(Globe);
const ThemedPlay = withUnistyles(Play);
const ThemedChevron = withUnistyles(ChevronRight);
const ThemedPlus = withUnistyles(Plus);
const ThemedBack = withUnistyles(ArrowLeft);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const tabsIcon = <ThemedLayers size={17} uniProps={muted} />;
const historyIcon = <ThemedHistory size={16} uniProps={muted} />;
const filesIcon = <ThemedFolder size={16} uniProps={muted} />;
const changesIcon = <ThemedFileDiff size={16} uniProps={muted} />;
const browserIcon = <ThemedGlobe size={16} uniProps={muted} />;
const playIcon = <ThemedPlay size={16} uniProps={muted} />;
const plusIcon = <ThemedPlus size={16} uniProps={muted} />;
const nextIcon = <ThemedChevron size={14} uniProps={muted} />;
const backIcon = <ThemedBack size={16} uniProps={muted} />;

interface MobileMenuProps {
  serverId: string;
  workspaceId: string;
  cwd: string | null;
  launcher: NewTabLauncher;
  tabs: WorkspaceTabDescriptor[];
  activeTabKey: string | null;
  scripts: WorkspaceScriptPayload[];
  liveTerminalIds: readonly string[];
  onSelectTab: (key: string) => void;
  renderTab: (
    tab: WorkspaceTabDescriptor,
    index: number,
    selected: boolean,
    onSelect: () => void,
    onOpenMenu: (menu: MobileTabActionMenu) => void,
  ) => ReactNode;
  onStartScript: (terminalId: string) => void;
  onViewTerminal: (terminalId: string) => void;
  explorerView: "changes" | "files";
  onOpenExplorer?: () => void;
}

type MobileTabsPageProps = Pick<
  MobileMenuProps,
  "serverId" | "tabs" | "activeTabKey" | "onSelectTab" | "renderTab" | "launcher"
>;

function WorkspaceMobileTabsPage({
  serverId,
  tabs,
  activeTabKey,
  onSelectTab,
  renderTab,
  launcher,
}: MobileTabsPageProps) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [tabMenu, setTabMenu] = useState<MobileTabActionMenu | null>(null);
  const revealWorkspace = usePanelStore((state) => state.showMobileAgent);
  const selectTab = useCallback(
    (key: string) => {
      onSelectTab(key);
      revealWorkspace();
    },
    [onSelectTab, revealWorkspace],
  );
  const showLauncher = useCallback(() => setCreating(true), []);
  const showTabs = useCallback(() => {
    setCreating(false);
    setTabMenu(null);
  }, []);

  return (
    <View testID="workspace-header-tabs-page">
      {(creating || tabMenu) && (
        <DropdownMenuItem leading={backIcon} closeOnSelect={false} onSelect={showTabs}>
          {t("common.actions.back")}
        </DropdownMenuItem>
      )}
      <TabsMenuItems
        creating={creating}
        tabMenu={tabMenu}
        serverId={serverId}
        tabs={tabs}
        activeTabKey={activeTabKey}
        launcher={launcher}
        renderTab={renderTab}
        onSelectTab={selectTab}
        onOpenMenu={setTabMenu}
        onNewTab={showLauncher}
        onLaunch={revealWorkspace}
      />
    </View>
  );
}

function TabsMenuItems({
  creating,
  tabMenu,
  serverId,
  tabs,
  activeTabKey,
  launcher,
  renderTab,
  onSelectTab,
  onOpenMenu,
  onNewTab,
  onLaunch,
}: Pick<
  MobileMenuProps,
  "serverId" | "tabs" | "activeTabKey" | "launcher" | "renderTab" | "onSelectTab"
> & {
  creating: boolean;
  tabMenu: MobileTabActionMenu | null;
  onOpenMenu: (menu: MobileTabActionMenu) => void;
  onNewTab: () => void;
  onLaunch: () => void;
}) {
  const { t } = useTranslation();
  if (tabMenu) {
    return (
      <>
        <DropdownMenuLabel>{tabMenu.title}</DropdownMenuLabel>
        <MobileTabMenuItems entries={tabMenu.entries} />
      </>
    );
  }
  if (creating) {
    return (
      <NewTabLauncherProvider value={launcher}>
        <WorkspaceNewTabMenuItems
          serverId={serverId}
          purpose="primary"
          host="main"
          onLaunch={onLaunch}
        />
      </NewTabLauncherProvider>
    );
  }
  return (
    <>
      <DropdownMenuLabel>{t("workspace.tabs.switcher.title")}</DropdownMenuLabel>
      {tabs.map((tab, index) => (
        <MobileTabSelection
          key={tab.key}
          tab={tab}
          index={index}
          selected={tab.key === activeTabKey}
          render={renderTab}
          onSelect={onSelectTab}
          onOpenMenu={onOpenMenu}
        />
      ))}
      {tabs.length > 0 && <DropdownMenuSeparator />}
      <DropdownMenuItem
        leading={plusIcon}
        trailing={nextIcon}
        closeOnSelect={false}
        onSelect={onNewTab}
        testID="mobile-bar-new-tab"
      >
        {t("workspace.tabs.actions.newTab")}
      </DropdownMenuItem>
    </>
  );
}

function MobileTabSelection({
  tab,
  index,
  selected,
  render,
  onSelect,
  onOpenMenu,
}: {
  tab: WorkspaceTabDescriptor;
  index: number;
  selected: boolean;
  render: MobileMenuProps["renderTab"];
  onSelect: MobileMenuProps["onSelectTab"];
  onOpenMenu: (menu: MobileTabActionMenu) => void;
}) {
  const select = useCallback(() => onSelect(tab.key), [onSelect, tab.key]);
  return render(tab, index, selected, select, onOpenMenu);
}

export function useWorkspaceMobileMenu({
  serverId,
  workspaceId,
  cwd,
  tabs,
  activeTabKey,
  scripts,
  liveTerminalIds,
  launcher,
  onSelectTab,
  renderTab,
  onStartScript,
  onViewTerminal,
  explorerView,
  onOpenExplorer,
}: MobileMenuProps) {
  const { t } = useTranslation();
  return useMemo(() => {
    const browserTitle = t("workspace.tabs.fallback.browser");
    const scriptsTitle = t("workspace.scripts.actions.play");
    const historyTitle = t("workspaceHistory.title");
    const tabsTitle = t("workspace.tabs.switcher.title");
    const pages: MenuPageDefinition[] = [
      {
        id: "history",
        title: historyTitle,
        content: <WorkspaceHistoryItems serverId={serverId} workspaceId={workspaceId} />,
      },
      {
        id: "browser",
        title: browserTitle,
        content: <BrowserLinks serverId={serverId} scripts={scripts} />,
      },
      {
        id: "scripts",
        title: scriptsTitle,
        content: scripts.length ? (
          <WorkspaceScriptsButton
            presentation="menu"
            serverId={serverId}
            workspaceId={workspaceId}
            scripts={scripts}
            liveTerminalIds={liveTerminalIds}
            onScriptTerminalStarted={onStartScript}
            onViewTerminal={onViewTerminal}
          />
        ) : (
          <DropdownMenuLabel>{t("workspace.mobileNavigation.noScripts")}</DropdownMenuLabel>
        ),
      },
      {
        id: "tabs",
        title: tabsTitle,
        content: (
          <WorkspaceMobileTabsPage
            serverId={serverId}
            tabs={tabs}
            activeTabKey={activeTabKey}
            launcher={launcher}
            onSelectTab={onSelectTab}
            renderTab={renderTab}
          />
        ),
      },
    ];
    const items = (
      <>
        <DropdownMenuSubTrigger
          id="history"
          leading={historyIcon}
          testID="workspace-header-history"
        >
          {historyTitle}
        </DropdownMenuSubTrigger>
        {onOpenExplorer ? (
          <DropdownMenuItem
            testID="workspace-header-explorer"
            leading={explorerView === "changes" ? changesIcon : filesIcon}
            onSelect={onOpenExplorer}
          >
            {t(explorerView === "changes" ? "panels.diff.changesLabel" : "panels.files.label")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSubTrigger
          id="browser"
          leading={browserIcon}
          testID="workspace-header-browser-links"
        >
          {browserTitle}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubTrigger id="scripts" leading={playIcon} testID="workspace-header-scripts">
          {scriptsTitle}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubTrigger id="tabs" leading={tabsIcon} testID="workspace-header-tabs">
          {tabsTitle}
        </DropdownMenuSubTrigger>
        {cwd ? (
          <WorkspaceActions menu serverId={serverId} workspaceId={workspaceId} cwd={cwd} />
        ) : null}
        <DropdownMenuSeparator />
      </>
    );
    return { items, pages };
  }, [
    activeTabKey,
    cwd,
    explorerView,
    launcher,
    onOpenExplorer,
    liveTerminalIds,
    onSelectTab,
    onStartScript,
    onViewTerminal,
    renderTab,
    scripts,
    serverId,
    t,
    tabs,
    workspaceId,
  ]);
}

function BrowserLinks({
  serverId,
  scripts,
}: {
  serverId: string;
  scripts: WorkspaceScriptPayload[];
}) {
  const { t } = useTranslation();
  const activeConnection = useHostRuntimeSnapshot(serverId)?.activeConnection ?? null;
  const preferredKind = useWorkspaceServiceRoutePreferencesStore(
    (state) => state.byServerId[serverId],
  );
  const links = resolveWorkspaceBrowserLinks({
    scripts,
    activeConnection,
    preferredKind,
    localBrowser: isWeb,
    canTunnel: getIsElectron(),
  });
  if (links.length) {
    return links.map(({ name, url }) => <BrowserLink key={name} name={name} url={url} />);
  }
  const hasRunningService = scripts.some(
    ({ type, lifecycle }) => type === "service" && lifecycle === "running",
  );
  return (
    <DropdownMenuLabel>
      {hasRunningService
        ? t("workspace.mobileNavigation.noReachableService")
        : t("workspace.mobileNavigation.noRunningServices")}
    </DropdownMenuLabel>
  );
}

function BrowserLink({ name, url }: { name: string; url: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const select = useCallback(
    (
      event?: Parameters<NonNullable<React.ComponentProps<typeof DropdownMenuItem>["onSelect"]>>[0],
    ) => {
      void openServiceUrl(url, { event }).catch(() =>
        toast.error(t("workspace.scripts.states.previewPlacementUnavailable")),
      );
    },
    [t, toast, url],
  );
  return (
    <DropdownMenuItem onSelect={select} leading={browserIcon}>
      {name}
    </DropdownMenuItem>
  );
}
