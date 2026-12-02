import type { PluginClientContext } from "@getpaseo/plugin/client";
import { BubbleControls } from "./client/controls.js";
import { collectTabIds, isDesktop, readTabLayout, readVisibleWorkspaceIds } from "./client/web.js";
import { command, reportTabs } from "./shared/contracts.js";

export default function contribute(client: PluginClientContext) {
  if (!isDesktop()) return () => {};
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
  let ids: string[] | null = null;
  let serverId: string | null = null;

  async function report() {
    try {
      serverId ??= (await client.rpc(command, {})).serverId;
      if (stopped || !serverId) return;
      const raw = readTabLayout();
      if (raw !== lastRaw) {
        lastRaw = raw;
        ids = raw === null ? null : collectTabIds(raw, serverId);
      }
      await client.rpc(reportTabs, {
        serverId,
        ids,
        workspaceIds: readVisibleWorkspaceIds(serverId),
      });
    } catch {
      // The daemon drops stale tab coverage until the desktop reconnects.
    } finally {
      if (!stopped) timer = setTimeout(() => void report(), 2_000);
    }
  }
  void report();
  return () => {
    stopped = true;
    clearTimeout(timer);
    removeCommand();
    removeScreen();
  };
}
