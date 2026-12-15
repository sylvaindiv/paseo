import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { launchPreparedTask, listLaunchWorktrees } from "./task-preparation.js";

test("concurrent clicks and a lost response replay one reviewed mission in the selected project", async () => {
  const id = randomUUID();
  const missions = new Map<string, string>();
  const create = vi.fn(
    async (input: {
      agentId: string;
      idempotencyKey: string;
      clientMessageId: string;
      prompt: string;
    }) => {
      expect([input.agentId, input.idempotencyKey, input.clientMessageId]).toEqual([id, id, id]);
      missions.set(input.idempotencyKey, input.prompt);
      return { id: input.agentId };
    },
  );
  const open = vi.fn(async () => ({ agents: { create } }));
  const api = {
    projects: {
      list: async () => ({
        projects: [{ projectId: "selected", projectRootPath: "/work/client" }],
      }),
    },
    workspaces: { open },
  } as unknown as PluginHandlerContext["paseo"];
  const input = {
    launchId: id,
    taskId: "things-task",
    projectId: "selected",
    title: "Tâche",
    brief: "Mon brief relu",
    sources: [{ label: "Brief client", url: "file:///work/client/Brief.md" }],
  };
  await Promise.all([launchPreparedTask(input, api), launchPreparedTask(input, api)]);
  expect((await launchPreparedTask(input, api)).agentId).toBe(id);
  expect(open.mock.calls.flat()).toEqual(["/work/client", "/work/client", "/work/client"]);
  expect([...missions.values()]).toEqual([
    "Mon brief relu\n\nSources\n\nBrief client — file:///work/client/Brief.md",
  ]);
  await expect(launchPreparedTask({ ...input, projectId: "missing" }, api)).rejects.toThrow(
    "indisponible",
  );
  expect(create).toHaveBeenCalledTimes(3);
});

test.each([
  { provider: "codex", planMode: true, modeId: "auto", toggle: true },
  { provider: "codex", planMode: false, modeId: "auto", toggle: true },
  { provider: "claude", planMode: true, modeId: "plan", toggle: false },
  { provider: "claude", planMode: false, modeId: "default", toggle: false },
])(
  "honors $provider profile and plan=$planMode",
  async ({ provider, planMode, modeId, toggle }) => {
    const launchId = randomUUID();
    const create = vi.fn(async () => ({ id: launchId }));
    const api = {
      config: {
        get: async () => ({
          config: {
            agentProfiles: [
              {
                id: "selected",
                provider,
                model: "test-model",
                thinkingOptionId: "high",
                modeId: toggle ? "auto" : "plan",
                featureValues: { retained: "value" },
              },
            ],
          },
        }),
      },
      providers: {
        listFeatures: async () => ({
          features: toggle ? [{ type: "toggle", id: "plan_mode" }] : [],
        }),
        listModes: async () => ({ modes: [{ id: "default" }, { id: "plan" }] }),
      },
      workspaces: { open: async () => ({ agents: { create }, current: () => null }) },
    } as unknown as PluginHandlerContext["paseo"];
    await launchPreparedTask(
      {
        launchId,
        projectId: "",
        projectFolder: "/work/client",
        taskId: "test",
        title: "Test",
        brief: "Mission",
        sources: [],
        profileId: "selected",
        planMode,
      },
      api,
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        launchProfileId: "selected",
        config: {
          provider: provider + "/test-model",
          modeId,
          thinkingOptionId: "high",
          featureValues: { retained: "value", ...(toggle ? { plan_mode: planMode } : {}) },
        },
      }),
    );
  },
);

test("lists active worktrees of the selected project across pages", async () => {
  const project = { projectId: "git", projectKind: "git", workspaceIsolation: "both" };
  const worktree = {
    id: "first",
    name: "Travail en cours",
    gitRuntime: { currentBranch: "fix/current" },
    projectId: "git",
    workspaceDirectory: "/work/first",
    workspaceKind: "worktree",
  };
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      entries: [
        worktree,
        { ...worktree, id: "archiving", archivingAt: "now" },
        { ...worktree, id: "local", workspaceKind: "local_checkout" },
        { ...worktree, id: "other", projectId: "other" },
      ],
      pageInfo: { nextCursor: "next" },
    })
    .mockResolvedValueOnce({
      entries: [{ ...worktree, id: "second", name: "Second", gitRuntime: null }],
      pageInfo: { nextCursor: null },
    });
  const api = {
    projects: { list: async () => ({ projects: [project] }) },
    workspaces: { list },
  } as unknown as PluginHandlerContext["paseo"];
  expect(await listLaunchWorktrees(api, "git")).toEqual({
    worktrees: [
      { id: "first", name: "Travail en cours · fix/current" },
      { id: "second", name: "Second" },
    ],
  });
  expect(list).toHaveBeenLastCalledWith({
    filter: { projectId: "git" },
    page: { limit: 200, cursor: "next" },
  });
  project.workspaceIsolation = "local";
  expect(await listLaunchWorktrees(api, "git")).toMatchObject({
    worktrees: [],
    unavailable: expect.any(String),
  });
  expect(list).toHaveBeenCalledTimes(2);
});

test("reuses the requested worktree and rejects it if archived before launch", async () => {
  const launchId = randomUUID();
  const create = vi.fn(async () => ({ id: launchId }));
  const refresh = vi
    .fn()
    .mockResolvedValueOnce({
      id: "chosen",
      projectId: "git",
      workspaceKind: "worktree",
      workspaceDirectory: "/work/chosen",
    })
    .mockResolvedValueOnce(null);
  const open = vi.fn();
  const api = {
    agents: { ref: () => ({ refresh: async () => null }) },
    projects: {
      list: async () => ({
        projects: [{ projectId: "git", projectKind: "git", projectRootPath: "/work/root" }],
      }),
    },
    workspaces: { open, ref: () => ({ refresh, agents: { create } }) },
  } as unknown as PluginHandlerContext["paseo"];
  const input = {
    launchId,
    projectId: "git",
    taskId: "task",
    title: "Test",
    brief: "Mission",
    sources: [],
  };
  const target = { kind: "existingWorktree", workspaceId: "chosen" } as const;
  await expect(launchPreparedTask(input, api, target)).resolves.toEqual({ agentId: launchId });
  await expect(launchPreparedTask(input, api, target)).rejects.toThrow(
    "Ce worktree est indisponible",
  );
  expect(create).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
});
