import type { PluginClientContext } from "@getpaseo/plugin/client";
import { BubbleControls } from "./client/controls.js";
import {
  collectTabActivity,
  isDesktop,
  readDesktopWorkspaceDisplay,
  readTabLayout,
  readVisibleWorkspaceIds,
  recentAgentIds,
  watchTabFocus,
} from "./client/web.js";
import { parseBubbleCloseShortcut } from "./client/shortcut.js";
import { command, reportTabs, setCloseShortcut } from "./shared/contracts.js";

export default function contribute(client: PluginClientContext) {
  if (!isDesktop()) return () => {};
  const removeShortcut = client.addKeyboardShortcut?.({
    id: "close-panel",
    label: "Bulles de projets · Fermer le panneau",
    combo: "Escape",
    context: "project-bubbles",
    global: true,
    async apply(combo, restoring) {
      const shortcut = parseBubbleCloseShortcut(combo);
      if (shortcut === undefined) return "singleCombo";
      return (await client.rpc(setCloseShortcut, { shortcut, restoring })).error;
    },
  });
  const removeScreen = client.addScreen({
    id: "bubbles",
    title: "Bulles de projets",
    Component: BubbleControls,
  });
  const removeCommand = client.addCommandCenterItem({
    id: "bubbles",
    title: "Bulles de projets",
    icon: "MessagesSquare",
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "bubbles" });
    },
  });
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastRaw: string | null = null;
  let lastPathname = "";
  let tabs: ReturnType<typeof collectTabActivity> = null;
  let lastFocused: string | null = null;
  let serverId: string | null = null;

  function reportTabsFor(host: string, focusOnly = false) {
    const { raw, pathname, active } = readTabLayout();
    if (raw !== lastRaw || pathname !== lastPathname) {
      lastRaw = raw;
      lastPathname = pathname;
      tabs = raw === null ? null : collectTabActivity(raw, host, pathname);
    }
    const focused = active ? (tabs?.focused ?? null) : null;
    if (focusOnly && focused === lastFocused) return;
    lastFocused = focused;
    return client.rpc(reportTabs, {
      serverId: host,
      ids: tabs?.ids ?? null,
      workspaceIds: readVisibleWorkspaceIds(host),
      recent: recentAgentIds(host, focused),
      workspaceDisplay: readDesktopWorkspaceDisplay(raw, host),
    });
  }

  async function report() {
    try {
      serverId ??= (await client.rpc(command, {})).serverId;
      if (stopped || !serverId) return;
      await reportTabsFor(serverId);
    } catch {
      // The daemon drops stale tab coverage until the desktop reconnects.
    } finally {
      if (!stopped) timer = setTimeout(() => void report(), 2_000);
    }
  }
  const stopWatching = watchTabFocus(() => {
    if (!stopped && serverId) void reportTabsFor(serverId, true)?.catch(() => undefined);
  });
  void report();
  return () => {
    stopped = true;
    clearTimeout(timer);
    stopWatching();
    removeShortcut?.();
    removeCommand();
    removeScreen();
  };
}
