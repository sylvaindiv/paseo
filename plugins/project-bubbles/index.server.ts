import { createPaseoApi, type PaseoProject } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { buildAgentDeepLink } from "@getpaseo/protocol/agent-deep-link";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { servePlacement, type PlacementInput } from "./server/placement.js";
import {
  command,
  readWorkspaceDisplay,
  reportTabs,
  setCloseShortcut,
  type WorkspaceDisplay,
} from "./shared/contracts.js";
import {
  activityProject,
  addFinishedReplyPreviews,
  completedReplyPreview,
  freshSidebarIds,
  isVisibleAgent,
  latestProjectConversation,
  projectConversationIndex,
  projectSnapshot,
  rememberSidebarIds,
  type BubbleActivity,
  type BubbleProject,
  type SidebarIds,
} from "./server/snapshot.js";

const localHome = join(homedir(), ".paseo");
const localRuntime = join(homedir(), "Library/Application Support/Paseo Project Bubbles");
const localApp = join(homedir(), "Applications/Paseo Local.app");
const interval = 3_000;

export default function contribute(server: PluginServerContext) {
  const home = process.env.PASEO_HOME || localHome;
  const local = home === localHome;
  const runtime = local ? localRuntime : join(home, "project-bubbles");
  const listen = process.env.PASEO_LISTEN ?? (local ? "127.0.0.1:6767" : null);
  const port = listen?.match(/:(\d+)$/)?.[1];
  const supported = process.platform === "darwin" && !!port;
  const daemon = new DaemonClient({
    url: `ws://127.0.0.1:${port ?? "6767"}/ws`,
    clientId: "project-bubbles",
    clientType: "cli",
    connectTimeoutMs: 2_500,
    reconnect: { enabled: true },
  });
  const client = createPaseoApi(daemon);
  const icons = new Map<string, { revision: string | undefined; asset: BubbleProject["asset"] }>();
  let helper: ChildProcessWithoutNullStreams | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let connected = false;
  let serverId: string | null = null;
  let tabIds: SidebarIds | null = null;
  let workspaceDisplay: WorkspaceDisplay | null = null;
  let workspaceIds: SidebarIds | null = null;
  let projects: BubbleProject[] = [];
  let openableAgentIds = new Set<string>();
  let projectAgents = projectConversationIndex([]);
  let recentAgentIds: string[] = [];
  const pendingActivity = new Map<string, BubbleActivity>();
  const finishedPreviews = new Map<string, string>();
  let escapeAvailable: boolean | undefined;
  let closeShortcut: { keyCode: number; modifiers: number } | null = { keyCode: 53, modifiers: 0 };
  let catalog = new Map<string, BubbleProject>();
  let placement: ReturnType<typeof servePlacement> | undefined;
  let widgetRequests: NonNullable<PlacementInput["requests"]> = [];
  let lastRequests = "";

  function bubbleRequests() {
    return widgetRequests.filter(
      ({ agentId, projectId }) => projectAgents.has(agentId) && catalog.has(projectId),
    );
  }

  function publishRequests() {
    const requests = online && helper ? bubbleRequests() : [];
    const visible = new Set(projects.map(({ id }) => id));
    const extra = [...new Set(requests.map(({ projectId }) => projectId))].flatMap((id) => {
      const project = catalog.get(id);
      return !visible.has(id) && project ? [project] : [];
    });
    const data = JSON.stringify({ requests, extra });
    if (data === lastRequests) return;
    lastRequests = data;
    send({ requests, extra });
  }
  let online = false;
  let partial = true;
  let lastSnapshot = "";
  let lastDiagnostic = "";

  function send(message: object) {
    if (helper?.stdin.writable) helper.stdin.write(JSON.stringify(message) + "\n");
  }

  function publish(activity?: BubbleProject) {
    const snapshot = JSON.stringify({ projects, online, partial });
    if (snapshot === lastSnapshot && !activity) return;
    lastSnapshot = snapshot;
    send({ snapshot: { projects, online, partial }, activity });
    const diagnostic = JSON.stringify({
      online,
      partial,
      projects: projects.length,
      conversations: projects.reduce((count, project) => count + project.conversations.length, 0),
      projectIcons: projects.filter((project) => project.asset).length,
    });
    if (diagnostic !== lastDiagnostic) {
      lastDiagnostic = diagnostic;
      console.log(diagnostic);
    }
  }

  function openConversation(id: string) {
    if (stopped || !online || !serverId) return;
    if (placement?.open(id) || !local) return;
    const link = buildAgentDeepLink({ serverId, agentId: id });
    // Open the existing agent URL in the installed Local bundle, independently of the default handler.
    const opener = spawn("/usr/bin/open", ["-a", localApp, link], { stdio: "ignore" });
    opener.on("error", (error) => console.error("Ouverture de la conversation", error.message));
    opener.on("exit", (code) => {
      if (code !== 0) console.error("Ouverture de la conversation", code);
    });
  }

  function openProjectConversation(projectId: string) {
    const id = latestProjectConversation(
      projectId,
      projectAgents,
      recentAgentIds,
      freshSidebarIds(tabIds, Date.now()) ?? [],
    );
    if (id) openConversation(id);
  }

  function startWindow() {
    const child = spawn(join(runtime, "project-bubbles"), [join(runtime, "preferences.json")]);
    helper = child;
    send({ closeShortcut: { shortcut: closeShortcut } });
    child.stdin.on("error", () => {});
    child.stderr.on("data", (chunk: Buffer) => console.error(chunk.toString().trim()));
    child.on("error", (error) => console.error("Fenêtre des bulles", error.message));
    child.on("close", () => {
      if (helper !== child) return;
      helper = null;
      placement?.close();
      placement = undefined;
    });
    const actions = createInterface({ input: child.stdout });
    actions.on("line", (id) => {
      if (id.startsWith("{")) {
        try {
          const message = JSON.parse(id);
          if (message.type === "escape" && typeof message.available === "boolean")
            escapeAvailable = message.available;
          else if (message.type === "placement") placement?.publish(id);
          else if (message.type === "openProject" && typeof message.projectId === "string")
            openProjectConversation(message.projectId);
        } catch {
          // Ignore an invalid helper message.
        }
        return;
      }
      if (openableAgentIds.has(id)) openConversation(id);
    });
  }

  async function attachProjectIcons(
    registered: PaseoProject[],
    groups: BubbleProject[],
    activity?: BubbleProject,
  ) {
    const targets = new Map(groups.map((group) => [group.id, group]));
    if (activity && !targets.has(activity.id)) targets.set(activity.id, activity);
    const revisions = new Map(
      registered.map((project) => [
        project.projectId,
        project.projectIconRevision ?? project.projectCustomIconRevision,
      ]),
    );
    for (const id of icons.keys()) {
      if (!revisions.has(id)) icons.delete(id);
    }
    await Promise.all(
      [...targets.values()].map(async (group) => {
        const revision = revisions.get(group.id) ?? undefined;
        const cached = icons.get(group.id);
        if (cached && cached.revision === revision) {
          group.asset = cached.asset;
          return;
        }
        const result = await daemon.getProjectIcon(group.id).catch(() => null);
        if (!result || result.error) return;
        if (result.emoji) group.asset = { emoji: result.emoji };
        else if (result.icon) group.asset = { data: result.icon.data };
        icons.set(group.id, { revision, asset: group.asset });
      }),
    );
    if (activity) activity.asset = targets.get(activity.id)?.asset;
  }

  async function refresh() {
    let activity: BubbleProject | undefined;
    try {
      if (!serverId) serverId = (await readFile(join(home, "server-id"), "utf8")).trim();
      if (helper && !placement) {
        try {
          placement = servePlacement(serverId, ({ requests, collapse }) => {
            if (requests) {
              widgetRequests = requests;
              // A new connection must receive coverage even when it has no requests.
              lastRequests = "";
              publishRequests();
            }
            if (collapse) send({ collapse: true });
          });
        } catch (error) {
          console.error("Placement des bulles", (error as Error).message);
        }
      }
      if (!connected) {
        await daemon.connect();
        connected = true;
      }
      const observed = new Map(pendingActivity);
      const observedPreviews = new Map(finishedPreviews);
      const registeredProjects = client.projects.list().then((result) => result.projects);
      const conversations = (async () => {
        const entries = [];
        let cursor: string | undefined;
        do {
          const page = await client.agents.list({ scope: "active", page: { limit: 200, cursor } });
          entries.push(...page.entries);
          if (stopped) break;
          cursor = page.pageInfo.nextCursor ?? undefined;
        } while (cursor);
        return entries;
      })();
      const [registered, entries] = await Promise.all([registeredProjects, conversations]);
      const now = Date.now();
      const visibleWorkspaces = freshSidebarIds(workspaceIds, now);
      const openTabs = freshSidebarIds(tabIds, now);
      const requestAgents = new Set(widgetRequests.map(({ agentId }) => agentId));
      const groups = visibleWorkspaces
        ? projectSnapshot(
            registered,
            entries,
            openTabs ?? new Set(),
            visibleWorkspaces,
            requestAgents,
          )
        : [];
      partial = !visibleWorkspaces || !openTabs;
      if (visibleWorkspaces)
        activity = activityProject(registered, entries, visibleWorkspaces, observed, requestAgents);
      addFinishedReplyPreviews(activity ? [...groups, activity] : groups, observedPreviews);
      await attachProjectIcons(registered, groups, activity);
      projectAgents = projectConversationIndex(entries);
      openableAgentIds = new Set(
        visibleWorkspaces
          ? entries
              .filter(({ agent }) => isVisibleAgent(agent, visibleWorkspaces))
              .map(({ agent }) => agent.id)
          : [],
      );
      catalog = new Map(
        registered.map((project) => [
          project.projectId,
          {
            id: project.projectId,
            name: project.projectCustomName ?? project.projectDisplayName,
            conversations: [],
          },
        ]),
      );
      // Include projects already represented by a conversation even when the catalog is incomplete.
      for (const project of groups) catalog.set(project.id, project);
      projects = groups;
      online = true;
      if (visibleWorkspaces) consumeActivity(observed);
    } catch (error) {
      if (online || !lastDiagnostic) console.error("Lecture de Paseo", (error as Error).message);
      online = false;
      partial = true;
      projects = [];
      openableAgentIds.clear();
      projectAgents.clear();
      activity = undefined;
    }
    if (stopped) return;
    publish(activity);
    publishRequests();
    timer = setTimeout(() => void refresh(), interval);
  }

  function consumeActivity(observed: ReadonlyMap<string, BubbleActivity>) {
    for (const [id, event] of observed) {
      if (pendingActivity.get(id) === event) pendingActivity.delete(id);
    }
  }

  function queueActivity(id: string, state: BubbleActivity["state"], requestId?: string) {
    if (stopped || !helper) return;
    pendingActivity.delete(id);
    pendingActivity.set(id, { state, requestId });
  }

  server.on("agent.turn_started", ({ agent }) => {
    finishedPreviews.delete(agent.id);
  });
  server.on("agent.turn_ended", ({ agent, outcome, timeline }) => {
    if (outcome.kind === "completed") {
      const preview = completedReplyPreview(timeline);
      finishedPreviews.delete(agent.id);
      if (preview) finishedPreviews.set(agent.id, preview);
      const oldest = finishedPreviews.keys().next().value;
      if (finishedPreviews.size > 100 && oldest !== undefined) finishedPreviews.delete(oldest);
      queueActivity(agent.id, "finished");
    }
    if (outcome.kind === "failed") queueActivity(agent.id, "error");
  });
  server.on("agent.permission_requested", ({ agent, request }) => {
    if (request.kind !== "plan" && request.kind !== "question")
      queueActivity(agent.id, "waiting", request.id);
  });

  server.handle(setCloseShortcut, ({ shortcut, restoring }) => {
    if (!restoring && shortcut && !helper) return { error: "unavailableCombo" };
    if (!restoring && shortcut && escapeAvailable !== true) return { error: "keyboardPermission" };
    closeShortcut = shortcut;
    send({ closeShortcut: { shortcut } });
    return { error: null };
  });

  server.handle(command, ({ showHidden, enableEscape }) => {
    if (online && helper && showHidden) send({ showHidden });
    if (helper) send(enableEscape ? { enableEscape } : { checkEscape: true });
    const requests = bubbleRequests();
    return {
      serverId,
      online: online && helper !== null,
      partial,
      escapeAvailable,
      projects: projects.map((project) => ({
        id: project.id,
        name: project.name,
        waiting:
          requests.filter(({ projectId }) => projectId === project.id).length ||
          project.conversations.filter(({ state }) => state === "waiting").length,
      })),
    };
  });
  server.handle(readWorkspaceDisplay, () => workspaceDisplay);
  server.handle(
    reportTabs,
    ({ serverId: source, ids, workspaceIds: visible, recent, workspaceDisplay: display }) => {
      if (source === serverId) {
        const now = Date.now();
        tabIds = rememberSidebarIds(tabIds, ids, now);
        workspaceIds = rememberSidebarIds(workspaceIds, visible, now, 6_000);
        if (recent?.length) recentAgentIds = recent;
        if (display) workspaceDisplay = display;
      }
      return {};
    },
  );

  if (supported) {
    startWindow();
    void refresh();
  } else {
    console.log("Bulles flottantes indisponibles pour cet hôte.");
  }
  return async () => {
    stopped = true;
    clearTimeout(timer);
    placement?.close();
    placement = undefined;
    const child = helper;
    if (child) {
      const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
      child.stdin.end();
      const force = setTimeout(() => child.kill(), 700);
      await exited;
      clearTimeout(force);
    }
    try {
      await client.dispose();
    } finally {
      await daemon.close();
    }
  };
}
