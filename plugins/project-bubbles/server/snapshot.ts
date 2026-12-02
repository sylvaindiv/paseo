import type { PaseoAgent, PaseoAgentListResult, PaseoProject } from "@getpaseo/client";

export interface SidebarIds {
  ids: ReadonlySet<string>;
  received: number;
  emptySince?: number;
}

export function rememberSidebarIds(
  previous: SidebarIds | null,
  ids: string[] | null,
  now: number,
  emptyGrace = 0,
): SidebarIds | null {
  // A renderer without the sidebar mounted cannot invalidate another renderer's snapshot.
  if (ids === null) return previous;
  if (emptyGrace && !ids.length && previous?.ids.size) {
    const emptySince = previous.emptySince ?? now;
    if (now - emptySince < emptyGrace) return { ...previous, emptySince };
  }
  return { ids: new Set(ids), received: now };
}

export function freshSidebarIds(value: SidebarIds | null, now: number): ReadonlySet<string> | null {
  return value && now - value.received < 30_000 ? value.ids : null;
}

interface BubbleConversation {
  id: string;
  title: string;
  state: "waiting" | "running" | "paused";
}
export interface BubbleProject {
  id: string;
  name: string;
  conversations: BubbleConversation[];
  asset?: { emoji: string } | { data: string };
}

function conversationState(agent: PaseoAgent, openTabs: ReadonlySet<string>) {
  if (agent.pendingPermissions.length || agent.attentionReason === "permission") return "waiting";
  if (agent.status === "running" || agent.status === "initializing" || agent.activeTurn)
    return "running";
  return openTabs.has(agent.id) ? "paused" : null;
}

export function projectSnapshot(
  projects: PaseoProject[],
  entries: PaseoAgentListResult["entries"],
  openTabs: ReadonlySet<string>,
  visibleWorkspaces: ReadonlySet<string>,
): BubbleProject[] {
  const catalog = new Map(projects.map((project) => [project.projectId, project]));
  const result = new Map<string, BubbleProject>();
  const ordered = [...entries].sort((a, b) => b.agent.updatedAt.localeCompare(a.agent.updatedAt));
  for (const { agent, project } of ordered) {
    if (agent.archivedAt || !agent.workspaceId || !visibleWorkspaces.has(agent.workspaceId))
      continue;
    const state = conversationState(agent, openTabs);
    if (!state) continue;
    const registered = catalog.get(project.projectKey);
    const id = registered?.projectId ?? project.projectKey;
    let group = result.get(id);
    if (!group) {
      group = {
        id,
        name:
          registered?.projectCustomName ?? registered?.projectDisplayName ?? project.projectName,
        conversations: [],
      };
      result.set(id, group);
    }
    group.conversations.push({ id: agent.id, title: agent.title?.trim() || "Conversation", state });
  }
  return [...result.values()].sort(
    (a, b) =>
      Number(b.conversations.some(({ state }) => state === "waiting")) -
        Number(a.conversations.some(({ state }) => state === "waiting")) ||
      a.name.localeCompare(b.name),
  );
}
