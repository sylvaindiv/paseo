import { Platform } from "react-native";

declare const window: {
  location: { protocol: string; hostname: string };
  paseoDesktop?: unknown;
  localStorage: { getItem(key: string): string | null };
};

interface SidebarElement {
  getAttribute(name: string): string | null;
  getClientRects(): { length: number };
  querySelectorAll(selector: string): ArrayLike<SidebarElement>;
}

declare const document: {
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
  pane?: { tabs?: { target?: { kind?: string; agentId?: string } }[] };
}

export function collectTabIds(raw: string, serverId: string): string[] | null {
  try {
    const parsed = JSON.parse(raw);
    const layouts = parsed?.state?.layoutByWorkspace;
    if (parsed?.version !== 2 || !layouts || typeof layouts !== "object" || Array.isArray(layouts))
      return null;
    const ids = new Set<string>();
    function visit(node: LayoutNode) {
      if (node.kind === "group" && Array.isArray(node.group?.children)) {
        node.group.children.forEach(visit);
      } else if (node.kind === "pane" && Array.isArray(node.pane?.tabs)) {
        for (const { target } of node.pane.tabs) {
          if (target?.kind === "agent" && typeof target.agentId === "string")
            ids.add(target.agentId);
        }
      } else if (node.kind !== "pane" || node.pane?.tabs !== undefined) {
        throw new Error("Unrecognized workspace layout");
      }
    }
    for (const [key, layout] of Object.entries<{ root: LayoutNode }>(layouts)) {
      if (key.startsWith(serverId + ":")) visit(layout.root);
    }
    return [...ids];
  } catch {
    return null;
  }
}

export function readTabLayout() {
  try {
    return window.localStorage.getItem("workspace-layout-state");
  } catch {
    return null;
  }
}
