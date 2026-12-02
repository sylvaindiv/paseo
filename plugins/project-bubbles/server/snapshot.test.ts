import type { PaseoAgentListResult } from "@getpaseo/client";
import { expect, it } from "vitest";
import { freshSidebarIds, projectSnapshot, rememberSidebarIds } from "./snapshot.js";

function entry(id: string, workspaceId: string, status = "running", attentionReason?: string) {
  return {
    agent: { id, workspaceId, status, attentionReason, pendingPermissions: [], updatedAt: id },
    project: { projectKey: "project", projectName: "Project" },
  } as PaseoAgentListResult["entries"][number];
}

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
