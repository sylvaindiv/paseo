import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  Text,
  View,
  type PressableStateCallbackType,
  type LayoutChangeEvent,
} from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ResizeHandle } from "@/components/resize-handle";
import { TerminalPane } from "@/components/terminal-pane";
import { WorkspaceSurface } from "@/components/workspace-surface";
import { useReplicaQuery } from "@/data/query";
import { workspaceTerminalsPushRoute } from "@/data/push-router";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { buildTerminalsQueryKey } from "@/screens/workspace/terminals/state";
import { useExplorerTerminalStore } from "@/screens/workspace/explorer-terminal-store";
import type { Theme } from "@/styles/theme";
import type { WorkspaceFileOpenRequest } from "@/workspace/file-open";

const PlusIcon = withUnistyles(Plus);
const creatingShells = new Set<string>();
const noAction = () => {};

function terminalEmptyLabel(
  selected: "shell" | "script",
  creating: boolean,
  error: string | null,
  labels: { shellClosed: string; shellCreating: string; scriptStopped: string },
) {
  if (error) return error;
  if (selected === "script") return labels.scriptStopped;
  return creating ? labels.shellCreating : labels.shellClosed;
}

interface Props {
  workspaceKey: string;
  serverId: string;
  workspaceId: string;
  isWorkspaceFocused: boolean;
  children: ReactNode;
  onOpenWorkspaceFile: (request: WorkspaceFileOpenRequest) => void;
}

function useShell(workspaceKey: string, serverId: string, workspaceId: string) {
  const directory = useWorkspaceDirectory(serverId, workspaceId);
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const saved = useExplorerTerminalStore((state) => state.byWorkspace[workspaceKey]);
  const update = useExplorerTerminalStore((state) => state.update);
  const setPending = useExplorerTerminalStore((state) => state.setPending);
  const [hydrated, setHydrated] = useState(() => useExplorerTerminalStore.persist.hasHydrated());
  useEffect(() => useExplorerTerminalStore.persist.onFinishHydration(() => setHydrated(true)), []);
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => buildTerminalsQueryKey(serverId, directory, workspaceId || null),
    [serverId, directory, workspaceId],
  );
  const enabled = Boolean(client && connected && directory);
  const terminalQuery = useReplicaQuery({
    queryKey,
    enabled,
    pushEvent: "terminals_changed",
    meta: workspaceTerminalsPushRoute({ enabled, serverId, cwd: directory ?? "", workspaceId }),
    queryFn: () => client!.listTerminals(directory!, undefined, { workspaceId }),
  });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const createShell = useCallback(
    async (additional = false) => {
      if (!client || !enabled || !directory || creatingShells.has(workspaceKey)) return;
      creatingShells.add(workspaceKey);
      setPending(workspaceKey, true);
      setCreating(true);
      setError(null);
      try {
        const payload = await client.createTerminal(directory, undefined, undefined, {
          workspaceId,
        });
        if (!payload.terminal) throw new Error(payload.error ?? "Unable to create shell");
        const current = useExplorerTerminalStore.getState().byWorkspace[workspaceKey];
        const id = payload.terminal.id;
        const liveIds = terminalQuery.data?.terminals.map((terminal) => terminal.id);
        if (additional && current?.shellId && liveIds?.includes(current.shellId)) {
          update(workspaceKey, {
            extraShellIds: [
              ...(current.extraShellIds ?? []).filter((extraId) => liveIds.includes(extraId)),
              id,
            ],
            selectedShellId: id,
            selected: "shell",
          });
        } else {
          update(workspaceKey, { shellId: id, selectedShellId: undefined, selected: "shell" });
        }
        await queryClient.invalidateQueries({ queryKey });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setPending(workspaceKey, false);
        creatingShells.delete(workspaceKey);
        setCreating(false);
      }
    },
    [
      client,
      directory,
      enabled,
      queryClient,
      queryKey,
      setPending,
      terminalQuery.data,
      update,
      workspaceId,
      workspaceKey,
    ],
  );
  useEffect(() => {
    if (hydrated && terminalQuery.isSuccess && !saved?.shellId && !error) void createShell();
  }, [hydrated, terminalQuery.isSuccess, saved?.shellId, error, createShell]);

  return {
    directory,
    saved,
    update,
    terminalQuery,
    creating,
    error,
    createShell,
    canCreate: hydrated && enabled && terminalQuery.isSuccess,
  };
}

export function ExplorerTerminalDock({
  workspaceKey,
  serverId,
  workspaceId,
  isWorkspaceFocused,
  children,
  onOpenWorkspaceFile,
}: Props) {
  const { t } = useTranslation();
  const { directory, saved, update, terminalQuery, creating, error, createShell, canCreate } =
    useShell(workspaceKey, serverId, workspaceId);
  const [height, setHeight] = useState(0);
  const ratio = saved?.height ?? 0.35;
  const sizes = useMemo(() => [1 - ratio, ratio], [ratio]);
  const topStyle = useMemo(() => ({ flex: 1 - ratio, minHeight: 0 }), [ratio]);
  const bottomStyle = useMemo(() => [styles.bottom, { flex: ratio }], [ratio]);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height),
    [],
  );
  const onResize = useCallback(
    (_groupId: string, next: number[]) => {
      update(workspaceKey, { height: Math.min(0.85, Math.max(0.15, next[1] ?? 0.35)) });
    },
    [update, workspaceKey],
  );
  const liveIds = terminalQuery.data?.terminals.map((terminal) => terminal.id) ?? [];
  const shellId = saved?.shellId;
  const scriptId = saved?.scriptId;
  const selected = saved?.selected ?? "shell";
  const extras = (saved?.extraShellIds ?? []).filter((id) => liveIds.includes(id));
  const activeShellId = extras.find((id) => id === saved?.selectedShellId);
  const selectedId = selected === "script" ? scriptId : (activeShellId ?? shellId);
  const terminalId = liveIds.find((id) => id === selectedId);
  const emptyLabel = terminalEmptyLabel(selected, creating, error, {
    shellClosed: t("workspace.scripts.states.shellClosed"),
    shellCreating: t("workspace.scripts.states.shellCreating"),
    scriptStopped: t("workspace.scripts.states.scriptStopped"),
  });
  const activateTab = useCallback(
    (kind: "shell" | "script", id?: string) =>
      update(
        workspaceKey,
        kind === "script" ? { selected: kind } : { selected: kind, selectedShellId: id },
      ),
    [update, workspaceKey],
  );
  const addShell = useCallback(() => void createShell(true), [createShell]);
  const relaunchShell = useCallback(() => void createShell(), [createShell]);
  return (
    <View style={styles.root} onLayout={onLayout}>
      <View style={topStyle}>
        <WorkspaceSurface framed={false} testID="explorer-upper-surface">
          {children}
        </WorkspaceSurface>
      </View>
      <ResizeHandle
        testID="explorer-terminal-resize"
        direction="vertical"
        groupId="explorer-terminal"
        index={0}
        sizes={sizes}
        containerSize={height}
        onPreviewResizeSplit={onResize}
        onResizeSplit={onResize}
      />
      <View style={bottomStyle}>
        <ExplorerTerminalTabs
          extras={extras}
          activeShellId={activeShellId}
          selected={selected}
          showScript={Boolean(scriptId)}
          onSelect={activateTab}
          onAdd={addShell}
          addDisabled={!canCreate || creating}
        />
        <WorkspaceSurface framed={false} testID="explorer-terminal-surface">
          {error && terminalId ? (
            <Text accessibilityRole="alert" style={styles.emptyText}>
              {error}
            </Text>
          ) : null}
          {terminalId && directory ? (
            <TerminalPane
              key={terminalId}
              serverId={serverId}
              cwd={directory}
              terminalId={terminalId}
              isWorkspaceFocused={isWorkspaceFocused}
              isPaneFocused
              autoFocus={false}
              transparentSurface
              onOpenFileExplorer={noAction}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
            />
          ) : (
            <Pressable
              onPress={relaunchShell}
              disabled={!canCreate || creating || selected === "script"}
              style={styles.empty}
            >
              <Text style={styles.emptyText}>{emptyLabel}</Text>
            </Pressable>
          )}
        </WorkspaceSurface>
      </View>
    </View>
  );
}

const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function addButtonStyle({ hovered }: PressableStateCallbackType) {
  return [styles.tab, hovered && styles.hoveredTab];
}

function ExplorerTerminalTabs({
  extras,
  activeShellId,
  selected,
  showScript,
  onSelect,
  onAdd,
  addDisabled,
}: {
  extras: string[];
  activeShellId?: string;
  selected: "shell" | "script";
  showScript: boolean;
  onSelect: (kind: "shell" | "script", id?: string) => void;
  onAdd: () => void;
  addDisabled: boolean;
}) {
  const { t } = useTranslation();
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    if (selected === "shell" && activeShellId === extras.at(-1)) {
      scroll.current?.scrollToEnd({ animated: false });
    }
  }, [activeShellId, extras, selected]);
  return (
    <View style={styles.tabs}>
      <ScrollView
        ref={scroll}
        horizontal
        style={styles.tabScroll}
        showsHorizontalScrollIndicator={false}
      >
        <ExplorerTerminalTab
          label="Shell"
          testID="explorer-shell-tab"
          kind="shell"
          active={selected === "shell" && !activeShellId}
          onSelect={onSelect}
        />
        {extras.map((id, index) => (
          <ExplorerTerminalTab
            key={id}
            id={id}
            label={`Shell ${index + 2}`}
            kind="shell"
            active={selected === "shell" && activeShellId === id}
            onSelect={onSelect}
          />
        ))}
        {showScript ? (
          <ExplorerTerminalTab
            label="Script"
            testID="explorer-script-tab"
            kind="script"
            active={selected === "script"}
            onSelect={onSelect}
          />
        ) : null}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("workspace.tabs.actions.newTerminal")}
        testID="explorer-terminal-add"
        disabled={addDisabled}
        onPress={onAdd}
        style={addButtonStyle}
      >
        <PlusIcon size={16} uniProps={muted} />
      </Pressable>
    </View>
  );
}

function ExplorerTerminalTab({
  id,
  label,
  testID,
  kind,
  active,
  onSelect,
}: {
  id?: string;
  label: string;
  testID?: string;
  kind: "shell" | "script";
  active: boolean;
  onSelect: (kind: "shell" | "script", id?: string) => void;
}) {
  const accessibilityState = useMemo(() => ({ selected: active }), [active]);
  const onPress = useCallback(() => onSelect(kind, id), [id, kind, onSelect]);
  const style = useCallback(
    ({ hovered }: PressableStateCallbackType) => [
      styles.tab,
      hovered && styles.hoveredTab,
      active && styles.selectedTab,
    ],
    [active],
  );
  return (
    <Pressable
      accessibilityRole="tab"
      aria-selected={active}
      accessibilityState={accessibilityState}
      testID={testID}
      onPress={onPress}
      style={style}
    >
      <Text style={styles.tabText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: { flex: 1, minHeight: 0 },
  bottom: {
    minHeight: 0,
  },
  tabs: {
    height: theme.workspaceTabs.dockRailHeight,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.workspaceTabs.dockBackground,
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: theme.colors.border,
  },
  tabScroll: { flex: 1 },
  tab: {
    paddingHorizontal: theme.spacing[3],
    justifyContent: "center",
    height: theme.workspaceTabs.dockTabHeight,
    borderRadius: theme.workspaceTabs.radius,
  },
  hoveredTab: {
    backgroundColor: theme.workspaceTabs.dockHover,
  },
  selectedTab: {
    borderBottomWidth: theme.workspaceTabs.underlineHeight,
    borderBottomColor: theme.colors.accent,
    backgroundColor: theme.workspaceTabs.dockSelected,
  },
  tabText: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  empty: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
}));
