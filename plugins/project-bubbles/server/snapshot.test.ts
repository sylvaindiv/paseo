import type { PaseoAgentListResult } from "@getpaseo/client";
import { PARENT_AGENT_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import { expect, it } from "vitest";
import {
  activityProject,
  addFinishedReplyPreviews,
  completedReplyPreview,
  freshSidebarIds,
  latestProjectConversation,
  projectConversationIndex,
  projectSnapshot,
  rememberSidebarIds,
} from "./snapshot.js";

function entry(id: string, workspaceId: string, status = "running", attentionReason?: string) {
  return {
    agent: { id, workspaceId, status, attentionReason, pendingPermissions: [], updatedAt: id },
    project: { projectKey: "project", projectName: "Project" },
  } as PaseoAgentListResult["entries"][number];
}

it("keeps the first three lines of the final reply and stops at the current prompt", () => {
  const prompt = { type: "user_message", text: "Verify the export" } as const;
  const previous = { type: "assistant_message", text: "Earlier answer" } as const;
  const reply = {
    type: "assistant_message",
    text: "\nExport ready.\r\n\r\n  Totals checked.\nDuplicates removed.\nExtra details.",
  } as const;
  expect(completedReplyPreview([previous, prompt])).toBeUndefined();
  expect(
    completedReplyPreview([prompt, previous, reply, { type: "reasoning", text: "private" }]),
  ).toBe("Export ready.\nTotals checked.\nDuplicates removed.");
  expect(completedReplyPreview([prompt, { ...reply, text: "a".repeat(900) }])).toBe(
    `${"a".repeat(359)}…`,
  );
});

it("reopens the last selected conversation across project workspaces, including a closed tab", () => {
  const selected = entry("a-selected", "old-workspace", "idle");
  const newer = entry("z-newer", "current-workspace");
  const other = entry("other", "other-workspace");
  other.project = { ...other.project, projectKey: "another" };
  const archived = entry("archived", "current-workspace", "idle");
  archived.agent.archivedAt = "2026-12-02";
  const index = projectConversationIndex([selected, newer, other, archived]);
  expect(
    latestProjectConversation("project", index, ["archived", "other", "a-selected"], ["z-newer"]),
  ).toBe("a-selected");
  expect(latestProjectConversation("project", index, [], ["a-selected", "z-newer"])).toBe(
    "a-selected",
  );
  expect(latestProjectConversation("project", index, [], [])).toBe("z-newer");
  expect(latestProjectConversation("missing", index, ["other"], [])).toBeUndefined();
});

it("keeps new activity from closed tabs and shows the latest eligible project first", () => {
  const finished = entry("finished", "visible", "idle");
  const failed = entry("failed", "visible", "error");
  const other = entry("other", "visible", "idle");
  other.project = { ...other.project, projectKey: "other" };
  const waiting = entry("waiting", "visible", "running", "permission");
  waiting.agent.pendingPermissions = [
    { id: "approval", provider: "codex", name: "shell", kind: "tool" },
  ];
  const resolved = entry("resolved", "visible", "running", "permission");
  const hidden = entry("hidden", "hidden", "idle");
  const archived = entry("archived", "visible", "idle");
  archived.agent.archivedAt = "2026-12-02";
  const entries = [finished, failed, other, waiting, resolved, hidden, archived];
  const activities = new Map([
    [finished.agent.id, { state: "finished" }],
    [other.agent.id, { state: "finished" }],
    [failed.agent.id, { state: "error" }],
    [waiting.agent.id, { state: "waiting", requestId: "approval" }],
    [resolved.agent.id, { state: "waiting", requestId: "gone" }],
    [hidden.agent.id, { state: "finished" }],
    [archived.agent.id, { state: "finished" }],
  ] as const);

  const project = activityProject([], entries, new Set(["visible"]), activities);
  expect(project?.id).toBe("project");
  expect(project?.conversations.map(({ id, state }) => [id, state])).toEqual([
    ["waiting", "waiting"],
    ["failed", "error"],
    ["finished", "finished"],
  ]);
  addFinishedReplyPreviews(
    [project!],
    new Map([
      ["finished", "Export ready."],
      ["waiting", "Earlier answer."],
    ]),
  );
  expect(project?.conversations.map(({ replyPreview }) => replyPreview)).toEqual([
    undefined,
    undefined,
    "Export ready.",
  ]);
  expect(activityProject([], entries, new Set(["visible"]), new Map())).toBeUndefined();
});

it("limits running, waiting and paused conversations to shown workspaces, even under the same project", () => {
  const entries = [
    entry("visible-running", "visible"),
    entry("visible-waiting", "visible", "idle", "permission"),
    entry("visible-paused", "visible", "idle"),
    entry("hidden-running", "hidden"),
    entry("hidden-waiting", "hidden", "idle", "permission"),
    entry("hidden-paused", "hidden", "idle"),
  ];
  const openTabs = new Set(["visible-paused", "hidden-paused"]);
  const snapshot = projectSnapshot([], entries, openTabs, new Set(["visible"]));
  expect(snapshot[0]?.conversations.map(({ id }) => id).sort()).toEqual([
    "visible-paused",
    "visible-running",
    "visible-waiting",
  ]);
  expect(projectSnapshot([], entries, openTabs, new Set())).toEqual([]);
});

it("keeps subagents out of project bubbles, activity and project shortcuts", () => {
  const parent = entry("parent", "visible");
  const child = entry("subagent", "other-visible");
  child.agent.labels = { [PARENT_AGENT_ID_LABEL]: parent.agent.id };
  const entries = [parent, child];
  const visible = new Set(["visible", "other-visible"]);
  const tabs = new Set([child.agent.id]);

  expect(projectSnapshot([], entries, tabs, visible)[0]?.conversations.map(({ id }) => id)).toEqual(
    [parent.agent.id],
  );
  expect(
    activityProject([], entries, visible, new Map([[child.agent.id, { state: "finished" }]])),
  ).toBeUndefined();
  expect(latestProjectConversation("project", projectConversationIndex(entries), tabs, tabs)).toBe(
    parent.agent.id,
  );
});

it("keeps workspace ids and names on conversations, including when a closed tab triggers an alert", () => {
  const first = entry("first", "workspace-1", "idle");
  const second = entry("second", "workspace-2");
  for (const item of [first, second]) item.project.workspaceName = "Même nom";
  const visible = new Set(["workspace-1", "workspace-2"]);
  const snapshot = projectSnapshot([], [first, second], new Set(["first"]), visible);
  expect(
    snapshot[0]?.conversations.map(({ workspaceId, workspaceName }) => [
      workspaceId,
      workspaceName,
    ]),
  ).toEqual([
    ["workspace-2", "Même nom"],
    ["workspace-1", "Même nom"],
  ]);
  const activity = activityProject(
    [],
    [first],
    visible,
    new Map([["first", { state: "finished" }]]),
  );
  expect(activity?.conversations[0]).toMatchObject({
    workspaceId: "workspace-1",
    workspaceName: "Même nom",
  });
});

it("shows completed tabs and gives pending plans and questions priority over completion", () => {
  const entries = [
    entry("done", "visible", "idle", "finished"),
    entry("plan", "visible", "idle", "finished"),
    entry("question", "visible", "running"),
    entry("closed", "visible", "idle", "finished"),
  ];
  const visible = new Set(["visible"]);
  const requestAgents = new Set(["plan", "question"]);
  const snapshot = projectSnapshot([], entries, new Set(["done", "plan"]), visible, requestAgents);
  expect(snapshot[0]?.conversations.map(({ id, state }) => [id, state])).toEqual([
    ["question", "waiting"],
    ["plan", "waiting"],
    ["done", "finished"],
  ]);
  expect(
    activityProject(
      [],
      entries,
      visible,
      new Map([["plan", { state: "finished" }]]),
      requestAgents,
    ),
  ).toBeUndefined();
});

it("keeps the filtered sidebar through unavailable renderers, respects real empty lists, and expires stale rows", () => {
  const first = rememberSidebarIds(null, ["visible"], 1_000);
  const unavailable = rememberSidebarIds(first, null, 2_000);
  expect(freshSidebarIds(unavailable, 3_000)).toEqual(new Set(["visible"]));
  expect(freshSidebarIds(unavailable, 31_000)).toBeNull();
  const empty = rememberSidebarIds(unavailable, [], 4_000);
  expect(freshSidebarIds(empty, 4_000)).toEqual(new Set());
});

it("does not flash empty while the sidebar rebuilds, but clears after a stable empty report", () => {
  const valid = rememberSidebarIds(null, ["visible"], 1_000, 6_000);
  const transient = rememberSidebarIds(valid, [], 2_000, 6_000);
  expect(freshSidebarIds(transient, 3_000)).toEqual(new Set(["visible"]));
  const recovered = rememberSidebarIds(transient, ["visible"], 4_000, 6_000);
  const genuinelyEmpty = rememberSidebarIds(recovered, [], 5_000, 6_000);
  expect(freshSidebarIds(genuinelyEmpty, 8_000)).toEqual(new Set(["visible"]));
  const confirmed = rememberSidebarIds(genuinelyEmpty, [], 11_000, 6_000);
  expect(freshSidebarIds(confirmed, 11_000)).toEqual(new Set());
});
