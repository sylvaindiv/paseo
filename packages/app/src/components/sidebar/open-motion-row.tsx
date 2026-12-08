import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";
import { SidebarHeaderRow } from "@/components/sidebar/sidebar-header-row";
import { useToast } from "@/contexts/toast-context";
import { getResidentBrowserWebview } from "@/desktop/browser/resident-webviews";
import { getBrowserRecord, useBrowserStore } from "@/desktop/browser/store";
import { getDesktopHost } from "@/desktop/host";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import { getHostRuntimeStore, useHostRuntimeClient } from "@/runtime/host-runtime";
import {
  navigateToWorkspace,
  useActiveWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";
import { normalizeWorkspaceDescriptor, useSessionStore } from "@/stores/session-store";
import {
  collectAllPanes,
  collectAllTabs,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { openWorkspaceBrowser } from "@/workspace-tabs/browser";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";

const OPENMOTION_INTENT = "openmotion";

function OpenMotionIcon({ size }: { size: number }) {
  const style = useMemo(
    () => ({ width: size, fontSize: size, lineHeight: size, textAlign: "center" as const }),
    [size],
  );
  return (
    <Text aria-hidden style={style}>
      🎬
    </Text>
  );
}

function revealStudio(workspaceKey: string, url: string, restarted: boolean): string {
  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[workspaceKey];
  const existing =
    layout &&
    collectAllTabs(layout.root).find(
      (tab) => tab.target.kind === "browser" && tab.state === OPENMOTION_INTENT,
    );
  const browserId = existing?.target.kind === "browser" ? existing.target.browserId : undefined;
  const record = browserId ? getBrowserRecord(browserId) : null;
  if (
    browserId &&
    record &&
    (restarted || record.lastError || new URL(record.url).origin !== new URL(url).origin)
  ) {
    useBrowserStore.getState().updateBrowser(browserId, { url, lastError: null });
    const webview = getResidentBrowserWebview(browserId) as
      | (HTMLElement & { loadURL?(url: string): Promise<void> })
      | null;
    if (webview?.loadURL) void webview.loadURL(url).catch(() => undefined);
    else webview?.setAttribute("src", url);
  }
  const result = openWorkspaceBrowser({
    workspaceKey,
    url,
    browserId: record ? browserId : undefined,
    state: OPENMOTION_INTENT,
    intent: "reveal",
  });
  if (!result.ok) throw new Error(result.code);

  // Revealing the browser creates a companion launcher even in a new workspace.
  for (const pane of collectAllPanes(
    useWorkspaceLayoutStore.getState().layoutByWorkspace[workspaceKey].root,
  )) {
    const tabs = collectAllTabs({ kind: "pane", pane });
    if (tabs.length === 1 && tabs[0]?.target.kind === "new_tab") {
      store.closePane(workspaceKey, pane.id);
    }
  }

  return result.browserId;
}

export function OpenMotionRow({ onBeforeNavigate }: { onBeforeNavigate?: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const serverId = useLocalDaemonServerId() ?? "";
  const client = useHostRuntimeClient(serverId);
  const selection = useActiveWorkspaceSelection();
  const opening = useRef(false);
  const workspace = useSessionStore((state) =>
    state.sessions[serverId]?.workspaces
      .values()
      .find((entry) => entry.intent === OPENMOTION_INTENT && !entry.archivingAt),
  );

  const open = useCallback(async () => {
    if (opening.current) return;
    if (!client || !serverId) {
      toast.error(t("workspaceSetup.errors.hostDisconnected"));
      return;
    }

    opening.current = true;
    try {
      const openMotion = getDesktopHost()?.openMotion;
      if (!openMotion) throw new Error("OpenMotion is unavailable");
      const { url, restarted } = await openMotion.open();
      let destination = workspace;
      if (!destination) {
        const result = await client.createWorkspace({
          title: "OpenMotion",
          intent: OPENMOTION_INTENT,
          source: { kind: "directory", path: "~/Applis/Perso/openmotion" },
        });
        if (!result.workspace || result.error) {
          throw new Error(result.error ?? "Missing workspace");
        }
        destination = normalizeWorkspaceDescriptor(result.workspace);
        getHostRuntimeStore().acceptWorkspaceSnapshots(serverId, [destination]);
      }

      const workspaceId = destination.id;
      const workspaceKey = buildWorkspaceTabPersistenceKey({ serverId, workspaceId });
      if (!workspaceKey) throw new Error("Missing workspace identity");
      const browserId = revealStudio(workspaceKey, url, restarted);
      onBeforeNavigate?.();
      navigateToWorkspace({
        serverId,
        workspaceId,
        target: { kind: "browser", browserId },
      });
    } catch {
      toast.error(t("workspaceSetup.errors.failedOpenMotion"));
    } finally {
      opening.current = false;
    }
  }, [client, onBeforeNavigate, serverId, t, toast, workspace]);

  const latestOpen = useRef(open);
  latestOpen.current = open;
  useEffect(() => {
    const host = getDesktopHost();
    if (!client || !serverId || !host?.openMotion || !host.events?.on) return;
    let disposed = false;
    const check = () => {
      void host.openMotion
        ?.takeRequest()
        .then((pending) => {
          return pending && !disposed ? latestOpen.current() : undefined;
        })
        .catch(() => undefined);
    };
    const subscription = Promise.resolve(host.events.on("open-openmotion", check));
    void subscription.then(() => {
      return disposed ? undefined : check();
    });
    return () => {
      disposed = true;
      void subscription.then((unsubscribe) => unsubscribe());
    };
  }, [client, serverId]);

  return (
    <SidebarHeaderRow
      icon={OpenMotionIcon}
      label="OpenMotion"
      variant="inline"
      testID="sidebar-openmotion"
      isActive={
        !!workspace && selection?.serverId === serverId && selection.workspaceId === workspace.id
      }
      onPress={open}
    />
  );
}
