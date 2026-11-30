import { Portal, PortalHost } from "@gorhom/portal";
import { usePathname } from "expo-router";
import {
  ArrowLeft,
  ChevronRight,
  Ellipsis,
  FolderOpen,
  Globe,
  Layers,
  Play,
  Plus,
} from "lucide-react-native";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Keyboard, Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { useLastWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { buildHostWorkspaceRoute, parseHostWorkspaceRouteFromPathname } from "@/utils/host-routes";
import { navigateToHostWorkspaceRoute } from "@/navigation/workspace-route-navigation";

import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { WorkspaceScriptPayload } from "@getpaseo/protocol/messages";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getIsElectron, isWeb } from "@/constants/platform";
import { WorkspaceActions } from "@/git/workspace-actions";
import { useHostRuntimeSnapshot } from "@/runtime/host-runtime";
import { selectIsAgentListOpen, usePanelStore } from "@/stores/panel-store";
import { openServiceUrl } from "@/utils/open-service-url";
import { resolveWorkspaceBrowserLinks } from "@/utils/workspace-script-links";
import { useWorkspaceServiceRoutePreferencesStore } from "@/workspace-service-routes/store";
import type { Theme } from "@/styles/theme";
import { NewTabLauncherProvider, type NewTabLauncher } from "@/workspace-tabs/launcher";
import { WorkspaceNewTabMenuItems } from "./workspace-new-tab-menu";
import {
  WORKSPACE_MOBILE_BAR_HOST,
  MOBILE_BAR_CONTROL_HEIGHT,
  MOBILE_BAR_PADDING,
  MOBILE_BAR_BORDER_WIDTH,
  requestMobileBarMenu,
  takeMobileBarMenuRequest,
  type MobileBarMenu,
} from "./workspace-mobile-bar-navigation";
import { WorkspaceScriptsButton } from "./workspace-scripts-button";
import { MobileTabMenuItems, type MobileTabActionMenu } from "./workspace-tab-trailing-accessory";
import type { WorkspaceTabDescriptor } from "./workspace-tabs-types";

const ThemedLayers = withUnistyles(Layers);
const ThemedFolder = withUnistyles(FolderOpen);
const ThemedEllipsis = withUnistyles(Ellipsis);
const ThemedGlobe = withUnistyles(Globe);
const ThemedPlay = withUnistyles(Play);
const ThemedChevron = withUnistyles(ChevronRight);
const ThemedPlus = withUnistyles(Plus);
const ThemedBack = withUnistyles(ArrowLeft);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const tabsIcon = <ThemedLayers size={17} uniProps={muted} />;
const projectsIcon = <ThemedFolder size={17} uniProps={muted} />;
const actionsIcon = <ThemedEllipsis size={17} uniProps={muted} />;
const browserIcon = <ThemedGlobe size={16} uniProps={muted} />;
const playIcon = <ThemedPlay size={16} uniProps={muted} />;
const plusIcon = <ThemedPlus size={16} uniProps={muted} />;
const nextIcon = <ThemedChevron size={14} uniProps={muted} />;
const backIcon = <ThemedBack size={16} uniProps={muted} />;
const COMPACT = { isCompact: true } as const;

interface MobileBarProps {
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
}

export function WorkspaceMobileBar(props: MobileBarProps) {
  return (
    <Portal hostName={WORKSPACE_MOBILE_BAR_HOST}>
      <MobileBar {...props} />
    </Portal>
  );
}

function MobileBar(props: MobileBarProps) {
  return (
    <MobileBarFrame>
      <TabsMenu {...props} />
      <ActionsMenu {...props} />
    </MobileBarFrame>
  );
}

export function WorkspaceMobileBarFooter() {
  const pathname = usePathname();
  if (pathname === "/schedules") return <WorkspaceReturnBar />;
  if (parseHostWorkspaceRouteFromPathname(pathname) === null) return null;
  return <PortalHost name={WORKSPACE_MOBILE_BAR_HOST} />;
}

export function WorkspaceMobileBarUnavailable() {
  return (
    <Portal hostName={WORKSPACE_MOBILE_BAR_HOST}>
      <WorkspaceReturnBar unavailable />
    </Portal>
  );
}

function WorkspaceReturnBar({ unavailable = false }: { unavailable?: boolean }) {
  const { t } = useTranslation();
  const workspace = useLastWorkspaceSelection();
  const openProjects = usePanelStore((state) => state.openAgentListForLayout);
  const returnToWorkspace = useCallback(
    (menu: MobileBarMenu) => {
      if (unavailable || !workspace) {
        openProjects(COMPACT);
        return;
      }
      requestMobileBarMenu(menu, workspace);
      navigateToHostWorkspaceRoute(
        buildHostWorkspaceRoute(workspace.serverId, workspace.workspaceId),
      );
    },
    [openProjects, unavailable, workspace],
  );
  const openTabs = useCallback(() => returnToWorkspace("tabs"), [returnToWorkspace]);
  const openActions = useCallback(() => returnToWorkspace("actions"), [returnToWorkspace]);

  return (
    <MobileBarFrame>
      <Pressable
        accessibilityRole="button"
        style={projectsStyle}
        onPress={openTabs}
        testID="mobile-bar-tabs"
      >
        <BarLabel icon={tabsIcon}>{t("workspace.mobileNavigation.tabs")}</BarLabel>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        style={projectsStyle}
        onPress={openActions}
        testID="mobile-bar-actions"
      >
        <BarLabel icon={actionsIcon}>{t("workspace.mobileNavigation.actions")}</BarLabel>
      </Pressable>
    </MobileBarFrame>
  );
}

function MobileBarFrame({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const projectsOpen = usePanelStore((state) => selectIsAgentListOpen(state, COMPACT));
  const toggleProjects = usePanelStore((state) => state.toggleAgentListForLayout);
  const openProjects = useCallback(() => {
    Keyboard.dismiss();
    toggleProjects(COMPACT);
  }, [toggleProjects]);

  return (
    <View style={styles.bar(insets.bottom)} testID="workspace-mobile-bar">
      <Pressable
        accessibilityRole="button"
        style={projectsStyle}
        aria-expanded={projectsOpen}
        onPress={openProjects}
        testID="mobile-bar-projects"
      >
        <BarLabel icon={projectsIcon}>{t("settings.projects")}</BarLabel>
      </Pressable>
      {children}
    </View>
  );
}

function useRequestedMenu(menu: MobileBarMenu, serverId: string, workspaceId: string) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (takeMobileBarMenuRequest(menu, serverId, workspaceId)) setOpen(true);
  }, [menu, serverId, workspaceId]);
  return [open, setOpen] as const;
}

function TabsMenu({
  serverId,
  workspaceId,
  tabs,
  activeTabKey,
  onSelectTab,
  renderTab,
  launcher,
}: MobileBarProps) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [tabMenu, setTabMenu] = useState<MobileTabActionMenu | null>(null);
  const [menuOpen, setMenuOpen] = useRequestedMenu("tabs", serverId, workspaceId);
  const revealWorkspace = usePanelStore((state) => state.showMobileAgent);
  const selectTab = useCallback(
    (key: string) => {
      onSelectTab(key);
      revealWorkspace();
    },
    [onSelectTab, revealWorkspace],
  );
  const handleOpenChange = useCallback(
    (open: boolean) => {
      setMenuOpen(open);
      if (open) Keyboard.dismiss();
      else {
        setCreating(false);
        setTabMenu(null);
      }
    },
    [setMenuOpen],
  );
  const showLauncher = useCallback(() => setCreating(true), []);
  const showTabs = useCallback(() => {
    setCreating(false);
    setTabMenu(null);
  }, []);

  return (
    <DropdownMenu open={menuOpen} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger
        style={triggerStyle}
        testID="workspace-tab-switcher-trigger"
        accessibilityRole="button"
        accessibilityLabel={t("workspace.tabs.switcher.trigger", { count: tabs.length })}
      >
        <BarLabel icon={tabsIcon}>{t("workspace.mobileNavigation.tabs")}</BarLabel>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        key={tabMenu?.title ?? String(creating)}
        side="top"
        align="center"
        fullWidth
        horizontalPadding={0}
        maxHeight={335}
        scrollable
        testID="mobile-bar-tabs-menu"
      >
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
      </DropdownMenuContent>
    </DropdownMenu>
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
  MobileBarProps,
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

function BarLabel({ icon, children }: { icon: ReactNode; children: string }) {
  return (
    <>
      {icon}
      <Text style={styles.label}>{children}</Text>
    </>
  );
}

function projectsStyle({ pressed }: { pressed: boolean }) {
  return [styles.control, pressed && styles.controlActive];
}

function triggerStyle({
  open,
  hovered,
  pressed,
}: {
  open: boolean;
  hovered: boolean;
  pressed: boolean;
}) {
  return [styles.control, (open || hovered || pressed) && styles.controlActive];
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
  render: MobileBarProps["renderTab"];
  onSelect: MobileBarProps["onSelectTab"];
  onOpenMenu: (menu: MobileTabActionMenu) => void;
}) {
  const select = useCallback(() => onSelect(tab.key), [onSelect, tab.key]);
  return render(tab, index, selected, select, onOpenMenu);
}

function ActionsMenu({
  serverId,
  workspaceId,
  cwd,
  scripts,
  liveTerminalIds,
  onStartScript,
  onViewTerminal,
}: MobileBarProps) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useRequestedMenu("actions", serverId, workspaceId);
  const [page, setPage] = useState<"root" | "browser" | "play">("root");
  const root = useCallback(() => setPage("root"), []);
  const browser = useCallback(() => setPage("browser"), []);
  const play = useCallback(() => setPage("play"), []);
  const reset = useCallback(
    (open: boolean) => {
      setMenuOpen(open);
      if (!open) root();
      else Keyboard.dismiss();
    },
    [root, setMenuOpen],
  );

  return (
    <DropdownMenu open={menuOpen} onOpenChange={reset}>
      <DropdownMenuTrigger
        style={triggerStyle}
        testID="mobile-bar-actions"
        accessibilityRole="button"
      >
        <BarLabel icon={actionsIcon}>{t("workspace.mobileNavigation.actions")}</BarLabel>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        width={278}
        maxHeight={360}
        scrollable
        testID="mobile-bar-actions-menu"
      >
        {page !== "root" && (
          <DropdownMenuItem leading={backIcon} closeOnSelect={false} onSelect={root}>
            {t("common.actions.back")}
          </DropdownMenuItem>
        )}
        {page === "root" && (
          <>
            <DropdownMenuItem
              leading={browserIcon}
              trailing={nextIcon}
              closeOnSelect={false}
              onSelect={browser}
            >
              {t("workspace.tabs.fallback.browser")}
            </DropdownMenuItem>
            <DropdownMenuItem
              leading={playIcon}
              trailing={nextIcon}
              closeOnSelect={false}
              onSelect={play}
            >
              {t("workspace.scripts.actions.play")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {cwd && (
              <WorkspaceActions menu serverId={serverId} workspaceId={workspaceId} cwd={cwd} />
            )}
          </>
        )}
        {page === "browser" && <BrowserLinks serverId={serverId} scripts={scripts} />}
        {page === "play" &&
          (scripts.length > 0 ? (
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
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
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

const styles = StyleSheet.create((theme) => ({
  bar: (bottom: number) => ({
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    paddingTop: MOBILE_BAR_PADDING,
    paddingBottom: Math.max(MOBILE_BAR_PADDING, bottom),
    paddingHorizontal: theme.spacing[2],
    backgroundColor: theme.colors.surface0,
    borderTopWidth: MOBILE_BAR_BORDER_WIDTH,
    borderTopColor: theme.colors.border,
  }),
  control: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    minHeight: MOBILE_BAR_CONTROL_HEIGHT,
    borderRadius: theme.borderRadius.md,
    paddingHorizontal: 9,
    gap: 6,
  },
  controlActive: { backgroundColor: theme.colors.surface2 },
  label: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
}));
