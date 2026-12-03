import type { PaseoAgent, PaseoAgentListResult, PaseoProject } from "@getpaseo/client";
import type { PluginLifecycleEvents } from "@getpaseo/plugin/server";
import { isDelegatedAgent } from "@getpaseo/protocol/agent-labels";

export function completedReplyPreview(
  timeline: PluginLifecycleEvents["agent.turn_ended"]["timeline"],
) {
  const last = timeline.findLast(
    (item) =>
      item.type === "user_message" || (item.type === "assistant_message" && item.text.trim()),
  );
  if (last?.type !== "assistant_message") return;
  const preview = last.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join("\n");
  return preview.length > 360 ? `${preview.slice(0, 359).trimEnd()}…` : preview;
}

export function addFinishedReplyPreviews(
  projects: BubbleProject[],
  previews: ReadonlyMap<string, string>,
) {
  for (const project of projects)
    for (const item of project.conversations)
      if (item.state === "finished") item.replyPreview = previews.get(item.id);
}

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
  state: "waiting" | "running" | "paused" | "finished" | "error";
  workspaceId: string;
  workspaceName: string | null;
  replyPreview?: string;
}
export interface BubbleActivity {
  state: Extract<BubbleConversation["state"], "waiting" | "finished" | "error">;
  requestId?: string;
}
export interface BubbleProject {
  id: string;
  name: string;
  conversations: BubbleConversation[];
  asset?: { emoji: string } | { data: string };
}

function conversationState(
  agent: PaseoAgent,
  openTabs: ReadonlySet<string>,
  requestAgents: ReadonlySet<string>,
) {
  if (
    requestAgents.has(agent.id) ||
    agent.pendingPermissions.length ||
    agent.attentionReason === "permission"
  )
    return "waiting";
  if (agent.status === "running" || agent.status === "initializing" || agent.activeTurn)
    return "running";
  if (!openTabs.has(agent.id)) return null;
  return agent.attentionReason === "finished" ? "finished" : "paused";
}

export function isVisibleAgent(
  agent: PaseoAgent,
  visibleWorkspaces: ReadonlySet<string>,
): agent is PaseoAgent & { workspaceId: string } {
  return isBubbleConversation(agent) && visibleWorkspaces.has(agent.workspaceId);
}

function isBubbleConversation(agent: PaseoAgent): agent is PaseoAgent & { workspaceId: string } {
  return !agent.archivedAt && !!agent.workspaceId && !isDelegatedAgent(agent);
}

export function projectConversationIndex(entries: PaseoAgentListResult["entries"]) {
  return new Map(
    entries
      .filter(({ agent }) => isBubbleConversation(agent))
      .map(({ agent, project }) => [
        agent.id,
        { projectId: project.projectKey, updatedAt: agent.updatedAt },
      ]),
  );
}

export function latestProjectConversation(
  projectId: string,
  index: ReturnType<typeof projectConversationIndex>,
  recent: Iterable<string>,
  open: Iterable<string>,
) {
  for (const id of recent) if (index.get(id)?.projectId === projectId) return id;
  for (const id of open) if (index.get(id)?.projectId === projectId) return id;
  let latest: string | undefined;
  let updatedAt = "";
  for (const [id, agent] of index) {
    if (agent.projectId === projectId && (!latest || agent.updatedAt > updatedAt)) {
      latest = id;
      updatedAt = agent.updatedAt;
    }
  }
  return latest;
}

export function projectSnapshot(
  projects: PaseoProject[],
  entries: PaseoAgentListResult["entries"],
  openTabs: ReadonlySet<string>,
  visibleWorkspaces: ReadonlySet<string>,
  requestAgents: ReadonlySet<string> = new Set(),
): BubbleProject[] {
  const ordered = [...entries].sort((a, b) => b.agent.updatedAt.localeCompare(a.agent.updatedAt));
  return groupConversations(projects, ordered, visibleWorkspaces, (agent) =>
    conversationState(agent, openTabs, requestAgents),
  ).sort(
    (a, b) =>
      Number(b.conversations.some(({ state }) => state === "waiting")) -
        Number(a.conversations.some(({ state }) => state === "waiting")) ||
      a.name.localeCompare(b.name),
  );
}

export function activityProject(
  projects: PaseoProject[],
  entries: PaseoAgentListResult["entries"],
  visibleWorkspaces: ReadonlySet<string>,
  activities: ReadonlyMap<string, BubbleActivity>,
  requestAgents: ReadonlySet<string> = new Set(),
): BubbleProject | undefined {
  if (!activities.size) return;
  const byId = new Map(entries.map((entry) => [entry.agent.id, entry]));
  const ordered = Array.from(activities.keys())
    .toReversed()
    .flatMap((id) => byId.get(id) ?? []);
  return groupConversations(projects, ordered, visibleWorkspaces, (agent) => {
    const activity = activities.get(agent.id);
    if (activity?.state === "finished" && requestAgents.has(agent.id)) return;
    if (
      activity?.requestId &&
      !agent.pendingPermissions.some(({ id }) => id === activity.requestId)
    )
      return;
    return activity?.state;
  })[0];
}

function groupConversations(
  projects: PaseoProject[],
  entries: PaseoAgentListResult["entries"],
  visibleWorkspaces: ReadonlySet<string>,
  stateFor: (agent: PaseoAgent) => BubbleConversation["state"] | null | undefined,
): BubbleProject[] {
  const catalog = new Map(projects.map((project) => [project.projectId, project]));
  const result = new Map<string, BubbleProject>();
  for (const { agent, project } of entries) {
    if (!isVisibleAgent(agent, visibleWorkspaces)) continue;
    const state = stateFor(agent);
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
    group.conversations.push({
      id: agent.id,
      title: agent.title?.trim() || "Conversation",
      state,
      workspaceId: agent.workspaceId,
      workspaceName: project.workspaceName?.trim() || null,
    });
  }
  return [...result.values()];
}
