import { afterEach, expect, it, vi } from "vitest";
import {
  collectTabActivity,
  readDesktopWorkspaceDisplay,
  readVisibleWorkspaceIds,
  recentAgentIds,
} from "./web.js";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
afterEach(() => vi.unstubAllGlobals());

function element(id: string, visible = true, children: unknown[] = []) {
  return {
    getAttribute: () => id,
    getClientRects: () => ({ length: Number(visible) }),
    querySelectorAll: () => children,
  };
}

it("reads only shown rows for the selected host, and handles duplicate rows", () => {
  const local = element("sidebar-workspace-row-local:open");
  const remote = element("sidebar-workspace-row-other:remote");
  const hidden = element("sidebar-workspace-row-local:hidden", false);
  const hiddenList = element("sidebar-list", false, [element("sidebar-workspace-row-local:old")]);
  vi.stubGlobal("document", {
    querySelectorAll: () => [
      element("sidebar-list", true, [local, remote, hidden, local]),
      hiddenList,
    ],
  });
  expect(readVisibleWorkspaceIds("local")).toEqual(["open"]);
});

it("distinguishes an empty sidebar from an unavailable sidebar", () => {
  vi.stubGlobal("document", { querySelectorAll: () => [element("sidebar-list")] });
  expect(readVisibleWorkspaceIds("local")).toEqual([]);
  vi.stubGlobal("document", { querySelectorAll: () => [] });
  expect(readVisibleWorkspaceIds("local")).toBeNull();
});

it("reports the active conversation for the current host and sorts open tabs by opening time", () => {
  const pane = (id: string, agentId: string, createdAt: number) => ({
    kind: "pane",
    pane: {
      id,
      focusedTabId: agentId,
      tabs: [{ tabId: agentId, createdAt, target: { kind: "agent", agentId } }],
    },
  });
  const raw = JSON.stringify({
    version: 2,
    state: {
      layoutByWorkspace: {
        "local:wks_one": {
          focusedPaneId: "left",
          root: {
            kind: "group",
            group: { children: [pane("left", "first", 1), pane("right", "newest", 3)] },
          },
        },
        "local:wks_two": { focusedPaneId: "main", root: pane("main", "other", 2) },
        "remote:wks_one": { focusedPaneId: "main", root: pane("main", "ignore", 4) },
      },
    },
  });
  expect(collectTabActivity(raw, "local", "/h/local/workspace/wks_one")).toEqual({
    ids: ["newest", "other", "first"],
    focused: "first",
  });
  expect(collectTabActivity(raw, "local", "/h/remote/workspace/wks_one")?.focused).toBeNull();
});

it("keeps the selection order across reloads and isolates each host's history", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  expect(recentAgentIds("local", "first")).toEqual(["first"]);
  expect(recentAgentIds("local", "second")).toEqual(["second", "first"]);
  expect(recentAgentIds("local", "first")).toEqual(["first", "second"]);
  expect(recentAgentIds("local", null)).toEqual(["first", "second"]);
  expect(recentAgentIds("remote", null)).toEqual([]);
});

it("shares the installed Mac app's preferences and conversation tabs for this host", () => {
  const location = { protocol: "paseo:", pathname: "/" };
  const state = {
    "sidebar-view": { hiddenProjectKeys: ["hidden"], hostFilters: ["private-filter"] },
    "sidebar-project-workspace-order": { projectOrder: ["second", "first"] },
    "sidebar-collapsed-sections": { collapsedProjectKeys: ["first"] },
  };
  vi.stubGlobal("window", {
    location,
    localStorage: {
      getItem: (key: keyof typeof state) => JSON.stringify({ state: state[key] }),
    },
  });
  const layout = {
    root: {
      kind: "pane",
      pane: {
        tabs: [{ target: { kind: "agent", agentId: "chat" } }, { target: { kind: "draft" } }],
      },
    },
  };
  const raw = JSON.stringify({
    version: 2,
    state: { layoutByWorkspace: { "mac:workspace": layout, "other:workspace": layout } },
  });
  expect(readDesktopWorkspaceDisplay(raw, "mac")).toEqual({
    hiddenProjectKeys: ["hidden"],
    projectOrder: ["second", "first"],
    pinnedWorkspaceOrder: [],
    workspaceOrderByProject: {},
    collapsedProjectKeys: ["first"],
    collapsedWorkspaceGroupKeys: [],
    collapsedPinned: false,
    conversationsByWorkspace: { "mac:workspace": ["chat"] },
  });
  expect(readDesktopWorkspaceDisplay('{"version":99}', "mac")).toBeUndefined();
  location.pathname = "/agent-launcher";
  expect(readDesktopWorkspaceDisplay(raw, "mac")).toBeUndefined();
  location.pathname = "/";
  location.protocol = "http:";
  expect(readDesktopWorkspaceDisplay(raw, "mac")).toBeUndefined();
});
