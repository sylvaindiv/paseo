import { expect, it, vi } from "vitest";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { applyWorkspaceDisplay } from "./workspace-display-sync";

vi.mock("./registry", () => ({ usePluginInstallations: () => [] }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async () => null,
    setItem: async () => undefined,
    removeItem: async () => undefined,
  },
}));

it("mirrors the Mac view and closes only tabs added by the sync", () => {
  const workspaceKey = "mac:workspace";
  const layout = useWorkspaceLayoutStore.getState();
  layout.openTab({
    workspaceKey,
    target: { kind: "agent", agentId: "phone" },
    intent: "reveal",
  });
  layout.openTab({ workspaceKey, target: { kind: "draft", draftId: "draft" }, intent: "new" });

  const display = {
    hiddenProjectKeys: ["hidden"],
    projectOrder: ["second", "first"],
    pinnedWorkspaceOrder: [],
    workspaceOrderByProject: {},
    collapsedProjectKeys: ["first"],
    collapsedWorkspaceGroupKeys: [],
    collapsedPinned: false,
    conversationsByWorkspace: {
      [workspaceKey]: ["desktop", "phone"],
      "different-host:workspace": ["skip"],
    },
  };
  applyWorkspaceDisplay("mac", display);
  applyWorkspaceDisplay("mac", display);
  const tabs = () =>
    layout
      .getWorkspaceTabs(workspaceKey)
      .flatMap(({ target }) =>
        target.kind === "agent" || target.kind === "draft" ? [target] : [],
      );
  expect(useSidebarViewStore.getState().hiddenProjectKeys).toEqual(["hidden"]);
  expect(useSidebarOrderStore.getState().projectOrder).toEqual(["second", "first"]);
  expect(useSidebarCollapsedSectionsStore.getState().collapsedProjectKeys).toEqual(
    new Set(["first"]),
  );
  expect(tabs()).toEqual([
    { kind: "agent", agentId: "phone" },
    { kind: "draft", draftId: "draft" },
    { kind: "agent", agentId: "desktop" },
  ]);
  expect(useWorkspaceLayoutStore.getState().layoutByWorkspace).not.toHaveProperty(
    "different-host:workspace",
  );
  applyWorkspaceDisplay("mac", { ...display, hiddenProjectKeys: [], conversationsByWorkspace: {} });
  expect(useSidebarViewStore.getState().hiddenProjectKeys).toEqual([]);
  expect(tabs()).toEqual([
    { kind: "agent", agentId: "phone" },
    { kind: "draft", draftId: "draft" },
  ]);
});
