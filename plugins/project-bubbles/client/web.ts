import { Platform } from "react-native";
import { workspaceDisplaySchema } from "../shared/contracts.js";

declare const window: {
  location: { pathname: string; protocol: string };
  paseoDesktop?: unknown;
  localStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  atob(value: string): string;
  addEventListener(type: string, callback: () => void, capture?: boolean): void;
  removeEventListener(type: string, callback: () => void, capture?: boolean): void;
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(id: number): void;
};

interface SidebarElement {
  getAttribute(name: string): string | null;
  getClientRects(): { length: number };
  querySelectorAll(selector: string): ArrayLike<SidebarElement>;
}

declare const document: {
  hasFocus(): boolean;
  querySelectorAll(selector: string): ArrayLike<SidebarElement>;
};

const sidebarLists =
  '[data-testid="sidebar-project-workspace-list-scroll"], [data-testid="sidebar-status-list-scroll"]';
const workspaceRowPrefix = "sidebar-workspace-row-";

export function readVisibleWorkspaceIds(serverId: string): string[] | null {
  try {
    const lists = Array.from(document.querySelectorAll(sidebarLists)).filter(
      (list) => list.getClientRects().length > 0,
    );
    if (!lists.length) return null;
    const prefix = workspaceRowPrefix + serverId + ":";
    const ids = new Set<string>();
    // Read mounted rows even below the fold. Collapsed groups and "Voir plus" omit their rows.
    const rows = lists.flatMap((list) =>
      Array.from(list.querySelectorAll('[data-testid^="sidebar-workspace-row-"]')),
    );
    for (const row of rows) {
      const testId = row.getAttribute("data-testid");
      if (
        testId?.startsWith(prefix) &&
        testId.length > prefix.length &&
        row.getClientRects().length
      ) {
        ids.add(testId.slice(prefix.length));
      }
    }
    return [...ids];
  } catch {
    return null;
  }
}

export function isDesktop() {
  return Platform.OS === "web" && typeof window !== "undefined" && !!window.paseoDesktop;
}

interface LayoutNode {
  kind?: string;
  group?: { children?: LayoutNode[] };
  pane?: {
    id?: string;
    focusedTabId?: string;
    tabs?: { tabId?: string; createdAt?: number; target?: { kind?: string; agentId?: string } }[];
  };
}

function currentWorkspaceKey(pathname: string, serverId: string): string | null {
  const route = /^\/h\/([^/]+)\/workspace\/([^/]+)\/?$/.exec(pathname);
  if (!route || decodeURIComponent(route[1]) !== serverId) return null;
  let id = decodeURIComponent(route[2]);
  if (id.startsWith("b64_")) {
    const bytes = window.atob(id.slice(4).replaceAll("-", "+").replaceAll("_", "/"));
    id = new TextDecoder().decode(Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)));
  }
  return `${serverId}:${id}`;
}

export function collectTabActivity(
  raw: string,
  serverId: string,
  pathname: string,
  conversationsByWorkspace?: Record<string, string[]>,
) {
  try {
    const parsed = JSON.parse(raw);
    const layouts = parsed?.state?.layoutByWorkspace;
    if (parsed?.version !== 2 || !layouts || typeof layouts !== "object" || Array.isArray(layouts))
      return null;
    const currentWorkspace = currentWorkspaceKey(pathname, serverId);
    const tabs = new Map<string, number>();
    let focused: string | null = null;
    function visit(node: LayoutNode, workspaceTabs: Set<string>, focusedPaneId?: string) {
      if (node.kind === "group" && Array.isArray(node.group?.children)) {
        node.group.children.forEach((child) => visit(child, workspaceTabs, focusedPaneId));
      } else if (node.kind === "pane" && Array.isArray(node.pane?.tabs)) {
        for (const { tabId, target, createdAt = 0 } of node.pane.tabs) {
          if (target?.kind !== "agent" || typeof target.agentId !== "string") continue;
          workspaceTabs.add(target.agentId);
          tabs.set(target.agentId, Math.max(tabs.get(target.agentId) ?? 0, createdAt));
          if (focusedPaneId && node.pane.id === focusedPaneId && tabId === node.pane.focusedTabId)
            focused = target.agentId;
        }
      } else if (node.kind !== "pane" || node.pane?.tabs !== undefined) {
        throw new Error("Unrecognized workspace layout");
      }
    }
    for (const [key, layout] of Object.entries<{ root: LayoutNode; focusedPaneId?: string }>(
      layouts,
    )) {
      if (key.startsWith(serverId + ":")) {
        const workspaceTabs = new Set<string>();
        visit(
          layout.root,
          workspaceTabs,
          key === currentWorkspace ? layout.focusedPaneId : undefined,
        );
        if (conversationsByWorkspace && workspaceTabs.size) {
          conversationsByWorkspace[key] = [...workspaceTabs];
        }
      }
    }
    const ids = [...tabs].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    return { ids, focused };
  } catch {
    return null;
  }
}

export function readDesktopWorkspaceDisplay(rawLayout: string | null, serverId: string) {
  // The installed Mac app owns the shared view. Dev and auxiliary windows have separate state.
  if (
    window.location.protocol !== "paseo:" ||
    ["/agent-launcher", "/desktop-capture"].includes(window.location.pathname)
  )
    return undefined;

  try {
    const readState = (key: string) => JSON.parse(window.localStorage.getItem(key) ?? "{}").state;
    const { hiddenProjectKeys = [] } = readState("sidebar-view") ?? {};
    const {
      projectOrder = [],
      pinnedWorkspaceOrder = [],
      workspaceOrderByProject = {},
    } = readState("sidebar-project-workspace-order") ?? {};
    const {
      collapsedProjectKeys = [],
      collapsedWorkspaceGroupKeys = [],
      collapsedPinned = false,
    } = readState("sidebar-collapsed-sections") ?? {};
    const conversationsByWorkspace = {};
    if (
      rawLayout !== null &&
      !collectTabActivity(rawLayout, serverId, "", conversationsByWorkspace)
    ) {
      return undefined;
    }
    const result = workspaceDisplaySchema.safeParse({
      hiddenProjectKeys,
      projectOrder,
      pinnedWorkspaceOrder,
      workspaceOrderByProject,
      collapsedProjectKeys,
      collapsedWorkspaceGroupKeys,
      collapsedPinned,
      conversationsByWorkspace,
    });
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function recentAgentIds(serverId: string, focused: string | null) {
  const key = `paseo:project-bubbles:recent:${serverId}`;
  let previous: string[] = [];
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(stored))
      previous = stored.filter((id) => typeof id === "string").slice(0, 5000);
  } catch {}
  if (!focused || previous[0] === focused) return previous;
  const next = [focused, ...previous.filter((id) => id !== focused)].slice(0, 5000);
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {}
  return next;
}

export function watchTabFocus(onFocus: () => void) {
  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined) return;
    frame = window.requestAnimationFrame(() => {
      frame = undefined;
      onFocus();
    });
  };
  const events = ["click", "keydown", "focus", "popstate"];
  for (const event of events) window.addEventListener(event, schedule, true);
  return () => {
    for (const event of events) window.removeEventListener(event, schedule, true);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
  };
}

export function readTabLayout() {
  try {
    return {
      raw: window.localStorage.getItem("workspace-layout-state"),
      pathname: window.location.pathname,
      active: document.hasFocus(),
    };
  } catch {
    return { raw: null, pathname: "", active: false };
  }
}
