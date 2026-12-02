import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { launchPreparedTask } from "./task-preparation.js";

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
      workspaces: { open: async () => ({ agents: { create } }) },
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
