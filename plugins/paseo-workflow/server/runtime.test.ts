import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { profiles } from "../shared/profiles";
import { z } from "zod";
import { Director } from "./director";
import { prepareAgent, runtime } from "./runtime";
import * as executionRouting from "./execution-routing";
import * as vibeIsland from "./vibe-island";
import { workflowSettings } from "./state";
import type { WorkflowPort } from "./workflow";

let directory: string;
let base: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "workflow-turn-proof-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("config", "user.name", "Workflow Test");
  git("config", "user.email", "workflow@example.invalid");
  await writeFile(path.join(directory, "feature.txt"), "base\n");
  git("add", "feature.txt");
  git("commit", "--quiet", "-m", "base");
  base = git("rev-parse", "HEAD");
  await writeFile(path.join(directory, "feature.txt"), "changed\n");
  git("commit", "--quiet", "-am", "change");
});
afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

test.each(["router", "planner", "plan-reviewer", "audit-deep", "final-review"])(
  "handoff executor preserves selected %s profile config without source-role preparation",
  async (role) => {
    const request: Parameters<typeof prepareAgent>[0] = {
      workspaceId: "workspace",
      launchProfileId: `paseo-workflow-${role}`,
      labels: { "paseo.workflow.role": "executor" },
      config: {
        provider: "codex",
        cwd: "/workspace",
        modeId: "default",
        featureValues: { plan_mode: true },
        writePolicy: "read_write",
      },
    };
    const api = { config: { get: async () => ({ config: { agentProfiles: profiles } }) } };
    const result = await prepareAgent(request, api as Parameters<typeof prepareAgent>[1]);
    expect(result).toEqual(
      ["router", "plan-reviewer", "audit-deep"].includes(role)
        ? { ...request, config: { ...request.config, writePolicy: "read_only" } }
        : request,
    );
  },
);

test("handoff cannot launch a deleted workflow profile", async () => {
  const request: Parameters<typeof prepareAgent>[0] = {
    workspaceId: "workspace",
    launchProfileId: "paseo-workflow-audit-deep",
    labels: { "paseo.workflow.role": "executor" },
    config: { provider: "codex", cwd: "/workspace" },
  };
  const api = { config: { get: async () => ({ config: { agentProfiles: [] } }) } };
  await expect(prepareAgent(request, api as Parameters<typeof prepareAgent>[1])).rejects.toThrow(
    "is missing",
  );
});

test.each([true, false])(
  "initial routing passes plan_mode=%s and preserves the session mode",
  async (planMode) => {
    const decision = {
      category: "bounded" as const,
      provider: "codex" as const,
      model: "gpt-5.6-sol",
      effort: "medium" as const,
      reason: "Test decision",
    };
    const classify = vi
      .spyOn(executionRouting, "classifyInitialExecution")
      .mockResolvedValue(decision);
    try {
      const request: Parameters<typeof prepareAgent>[0] = {
        workspaceId: "workspace",
        config: {
          provider: "codex",
          cwd: directory,
          modeId: "default",
          featureValues: { plan_mode: planMode, fast_mode: true },
        },
        modelRouting: { strategy: "jev", prompt: "Ajouter Auto" },
      };
      const api = {
        workspaces: { ref: () => ({ refresh: async () => ({ intent: "Mobile app" }) }) },
        providers: {
          listModels: async () => ({
            models: [{ id: decision.model, thinkingOptions: [{ id: decision.effort }] }],
          }),
        },
      };
      const signal = new AbortController().signal;
      const result = await prepareAgent(
        request,
        api as unknown as Parameters<typeof prepareAgent>[1],
        signal,
      );
      expect(classify).toHaveBeenCalledExactlyOnceWith(
        {
          prompt: "Ajouter Auto",
          modeId: "default",
          featureValues: request.config.featureValues,
          workspaceIntent: "Mobile app",
        },
        signal,
      );
      expect(result.config).toEqual({
        ...request.config,
        model: decision.model,
        thinkingOptionId: decision.effort,
      });
      expect(result.modelRouting).toEqual({ ...request.modelRouting, resolved: true });
    } finally {
      classify.mockRestore();
    }
  },
);

test("planner approval preserves the plan's authority and permits completion without a commit", async () => {
  const api = {
    config: { get: async () => ({ config: { agentProfiles: profiles } }) },
    workspaces: { ref: () => ({ refresh: async () => ({ intent: "Keep control" }) }) },
  };
  const result = await prepareAgent(
    {
      workspaceId: "workspace",
      launchProfileId: "paseo-workflow-planner",
      config: { provider: "codex", cwd: directory, systemPrompt: "No commit." },
    },
    api as unknown as Parameters<typeof prepareAgent>[1],
  );
  expect(result.config.systemPrompt).toContain("No commit.");
  expect(result.config.systemPrompt).toContain("does not expand authorization");
  expect(result.config.systemPrompt).toContain("only when explicitly authorized");
  expect(result.config.systemPrompt).toContain(
    "A validated local result without a commit is valid",
  );
  expect(result.config.systemPrompt).not.toContain(
    "create a functional commit after successful validation",
  );
});

function row(seq: number, item: AgentTimelineItem, turnId = "turn") {
  return {
    provider: "claude",
    item,
    turnId,
    timestamp: "2026-09-13T00:00:00Z",
    seqStart: seq,
    seqEnd: seq,
    sourceSeqRanges: [{ startSeq: seq, endSeq: seq }],
    collapsed: [],
  };
}

test("handoff discovers execution settings for the selected provider and workspace", async () => {
  const profile = {
    id: "custom",
    name: "Custom",
    provider: "custom-acp",
    model: "chosen",
    modeId: "plan",
    thinkingOptionId: "high",
    featureValues: { other: true },
  };
  const modes = [
    { id: "plan", label: "Plan" },
    { id: "execute", label: "Execute" },
  ];
  const features = [{ type: "toggle" as const, id: "other", label: "Other", value: true }];
  const requests: unknown[] = [];
  const api = {
    providers: {
      waitForReady: async (options: unknown) => {
        requests.push(options);
        return {
          entries: [{ provider: "custom-acp", status: "ready", modes, defaultModeId: "execute" }],
        };
      },
      listFeatures: async (config: unknown) => {
        requests.push(config);
        return { features };
      },
    },
  };
  const controller = runtime(
    api as unknown as Parameters<typeof runtime>[0],
    {} as Parameters<typeof runtime>[1],
  );
  const { port } = controller as unknown as { port: WorkflowPort };
  expect(await port.executionSettings(profile, "/workspace")).toEqual({
    modes,
    features,
    defaultModeId: "execute",
  });
  expect(requests).toEqual([
    { cwd: "/workspace" },
    {
      provider: "custom-acp/chosen",
      cwd: "/workspace",
      modeId: "plan",
      thinkingOptionId: "high",
      featureValues: { other: true },
    },
  ]);
});

test("transcript history requests projected pages while timeline and turn default to canonical", async () => {
  const prompt = row(1, { type: "user_message", text: "Implement" });
  const answer = row(2, { type: "assistant_message", text: "Complete answer" });
  const refetch = vi.fn(async ({ cursor }: { cursor?: string }) =>
    cursor
      ? { entries: [prompt], hasOlder: false }
      : { entries: [answer], hasOlder: true, startCursor: "older-page" },
  );
  const api = { agents: { ref: () => ({ timeline: { refetch } }) } };
  const controller = runtime(
    api as unknown as Parameters<typeof runtime>[0],
    {} as Parameters<typeof runtime>[1],
  );
  const { port } = controller as unknown as { port: WorkflowPort };

  expect(await port.timeline("planner", "projected")).toEqual([prompt.item, answer.item]);
  expect(refetch.mock.calls.map(([request]) => request)).toEqual([
    { limit: 200, projection: "projected" },
    { direction: "before", cursor: "older-page", limit: 200, projection: "projected" },
  ]);
  refetch.mockClear();

  expect(await port.timeline("planner")).toEqual([prompt.item, answer.item]);
  expect(await port.turn("planner", "turn")).toEqual({ key: "turn:2", items: [answer.item] });
  expect(refetch.mock.calls.map(([request]) => request)).toEqual([
    { limit: 200, projection: "canonical" },
    { direction: "before", cursor: "older-page", limit: 200, projection: "canonical" },
    { limit: 200, projection: "canonical" },
    { direction: "before", cursor: "older-page", limit: 200, projection: "canonical" },
  ]);
});

test.each([
  "assistant",
  "tool",
  "absent",
  "denied",
  "wrong-call",
  "legacy",
  "equal-seq",
  "wrong-turn",
  "no-output",
  "blank-output",
  "plan-only",
  "running-tool",
  "synthetic-pending",
  "synthetic-unknown",
] as const)("execution completion never starts an automatic review: %s", async (proof) => {
  const plan: AgentTimelineItem = {
    type: "tool_call",
    callId: proof === "wrong-call" ? "other-plan" : "plan",
    name: "ExitPlanMode",
    detail: { type: "plan", text: "Plan" },
    status: "completed",
    error: null,
    metadata:
      proof === "legacy"
        ? {}
        : {
            approved: proof !== "denied",
            ...(proof.startsWith("synthetic-")
              ? {
                  syntheticPermissionId: "permission",
                  approvalOutcome: proof === "synthetic-pending" ? "pending" : "outcome_unknown",
                }
              : {}),
          },
  };
  let output: AgentTimelineItem = {
    type: "assistant_message",
    text: proof === "blank-output" ? " \n" : "Implemented",
  };
  if (proof === "tool" || proof === "running-tool") {
    output = {
      type: "tool_call",
      callId: "execute",
      name: "shell",
      detail: { type: "shell", command: "git commit -m change", exitCode: 0 },
      status: proof === "running-tool" ? "running" : "completed",
      error: null,
    };
  } else if (proof === "plan-only") output = plan;
  const entries = [
    row(1, { type: "user_message", text: "Plan and implement after approval" }),
    ...(proof === "absent" ? [] : [row(2, plan, proof === "wrong-turn" ? "other-turn" : "turn")]),
    ...(proof === "no-output" ? [] : [row(proof === "equal-seq" ? 2 : 3, output)]),
  ];
  let state = workflowSettings.schema.parse({
    workflows: {
      planner: {
        id: "planner",
        plannerId: "planner",
        workspaceId: "workspace",
        activePlanId: "plan",
        intent: "Keep control",
        request: "Implement",
        constraints: [],
        assumptions: [],
        git: { startHead: base, targetBase: base, branch: "test", dirty: "" },
        recommendation: null,
        plans: {
          plan: {
            approved: true,
            context: {
              workspaceId: "workspace",
              agentId: "planner",
              permissionRequestId: "permission",
              callId: "plan",
              text: "Plan",
            },
          },
        },
      },
    },
  });
  const prompts: string[] = [];
  const api = {
    config: { get: async () => ({ config: { agentProfiles: profiles } }) },
    agents: {
      ref: (id: string) => ({
        refresh: async () => ({
          agent: {
            workspaceId: "workspace",
            labels: {},
            pendingPermissions: [],
            launchProfileId: `paseo-workflow-${id === "planner" ? "planner" : "final-review"}`,
            status: id === "planner" ? "idle" : "running",
            lastCompletedTurnId: "turn",
          },
        }),
        timeline: { refetch: async () => ({ entries, hasOlder: false }) },
        send: async (text: string) => {
          prompts.push(text);
        },
      }),
    },
    workspaces: {
      ref: () => ({
        refresh: async () => ({ workspaceDirectory: directory, intent: "Keep control" }),
        agents: { create: async () => ({ id: "final-manager" }) },
      }),
    },
  };
  const settings = {
    read: async () => ({ status: "ready", revision: "1", values: structuredClone(state) }),
    write: async (value: unknown) => {
      state = workflowSettings.schema.parse(value);
    },
  };
  const createRuntime = () =>
    runtime(
      api as unknown as Parameters<typeof runtime>[0],
      settings as unknown as Parameters<typeof runtime>[1],
    );
  await createRuntime().status("planner", "workspace");
  await createRuntime().status("planner", "workspace");
  expect(state.workflows.planner!.plans.plan!.final).toBeUndefined();
  expect(prompts).toEqual([]);
});

test.each(["persistence", "runtimeInfo"])(
  "handoff notification uses the source's native %s session",
  async (field) => {
    const end = vi.spyOn(vibeIsland, "endVibeIslandSession").mockResolvedValue(undefined);
    const ids: string[] = [];
    const api = {
      agents: {
        ref: (id: string) => {
          ids.push(id);
          return {
            refresh: async () => ({
              agent: {
                provider: "codex",
                cwd: "/source/workspace",
                [field]: { sessionId: "native-source" },
              },
            }),
          };
        },
      },
    };
    try {
      const controller = runtime(
        api as unknown as Parameters<typeof runtime>[0],
        {} as Parameters<typeof runtime>[1],
      );
      const { port } = controller as unknown as { port: WorkflowPort };
      await port.endHandoffSource("planner");
      expect(ids).toEqual(["planner"]);
      expect(end).toHaveBeenCalledExactlyOnceWith({
        provider: "codex",
        sessionId: "native-source",
        cwd: "/source/workspace",
      });
    } finally {
      end.mockRestore();
    }
  },
);

test("a failed source lookup cannot fail a launched handoff", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const api = {
    agents: {
      ref: () => ({
        refresh: async () => {
          throw new Error("lookup failed");
        },
      }),
    },
  };
  try {
    const controller = runtime(
      api as unknown as Parameters<typeof runtime>[0],
      {} as Parameters<typeof runtime>[1],
    );
    const { port } = controller as unknown as { port: WorkflowPort };
    await expect(port.endHandoffSource("planner")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
  }
});

function directorFixture() {
  const snapshot = {
    id: "director",
    workspaceId: "workspace",
    cwd: "/fixture",
    provider: "codex",
    labels: {} as Record<string, string>,
    status: "idle",
    activeTurn: null as object | null,
    pendingPermissions: [],
    lastUsage: { inputTokens: 10, outputTokens: 5 },
  };
  const agents = new Map([[snapshot.id, snapshot]]);
  const create = vi.fn(async (input: { agentId: string; labels: Record<string, string> }) => {
    agents.set(input.agentId, { ...snapshot, id: input.agentId, labels: input.labels });
    return { id: input.agentId };
  });
  const send = vi.fn(async (agentId: string, _prompt: string, _options: { messageId: string }) => {
    if (agentId !== snapshot.id) agents.get(agentId)!.activeTurn = {};
  });
  const cancel = vi.fn(async (id: string) => {
    agents.get(id)!.activeTurn = null;
  });
  const api = {
    agents: {
      ref: (id: string) => ({
        refresh: async () => ({ agent: agents.get(id) }),
        send: (prompt: string, options: { messageId: string }) => send(id, prompt, options),
        cancel: () => cancel(id),
      }),
    },
    workspaces: { ref: () => ({ agents: { create } }) },
    config: {
      get: async () => ({
        config: {
          agentProfiles: [
            {
              id: "luna",
              name: "Luna Low",
              provider: "codex",
              model: "fixture-luna",
              thinkingOptionId: "low",
            },
            {
              id: "sol",
              name: "Sol Medium",
              provider: "codex",
              model: "fixture-sol",
              thinkingOptionId: "medium",
            },
            {
              id: "astra",
              name: "Astra",
              provider: "codex",
              model: "fixture-astra",
              thinkingOptionId: "high",
            },
          ],
        },
      }),
    },
    providers: {
      listModels: async () => ({
        models: [
          { id: "fixture-luna", thinkingOptions: [{ id: "low" }] },
          { id: "fixture-sol", thinkingOptions: [{ id: "medium" }] },
          { id: "fixture-astra", thinkingOptions: [{ id: "high" }] },
        ],
      }),
    },
  };
  let values = { directors: {} };
  let revision = 0;
  const settings = {
    read: async () => ({
      status: "valid",
      revision: String(revision),
      values: structuredClone(values),
    }),
    write: async (next: typeof values, expected: string) => {
      expect(expected).toBe(String(revision));
      z.json().parse(next);
      values = structuredClone(next);
      revision++;
    },
  };
  const fresh = () =>
    new Director(
      api as unknown as ConstructorParameters<typeof Director>[0],
      settings as unknown as ConstructorParameters<typeof Director>[1],
    );
  const director = fresh();
  const context = { workspaceId: "workspace", agentId: snapshot.id };
  const mission = (profileId: string, file: string) => ({
    title: `Vérifier ${file}`,
    objective: "Lire le contenu",
    files: [file],
    acceptance: "Résumer le résultat",
    constraints: "Préserver le dossier",
    profileId,
  });
  const hookAgent = (id: string) => ({ ...agents.get(id)!, parentAgentId: null, title: null });
  const finish = async (id: string) => {
    const sent = send.mock.calls.findLast(([agentId]) => agentId === id)!;
    agents.get(id)!.activeTurn = null;
    await director.turn({
      agent: hookAgent(id),
      outcome: { kind: "completed" },
      turnId: "finished",
      timeline: [
        { type: "user_message", text: sent[1], clientMessageId: sent[2].messageId },
        { type: "assistant_message", text: "Contrôle effectué." },
      ],
    });
  };
  return { fresh, director, context, mission, agents, create, send, cancel, hookAgent, finish };
}

test("Director dispatches independent serial missions, then corrects in the original conversation", async () => {
  const { director, context, mission, create, send, finish } = directorFixture();
  const launch = async (profile: string, file: string) => {
    await director.command({ ...context, action: "propose", missions: [mission(profile, file)] });
    const waiting = (await director.status(context)).missions.find(
      (entry) => entry.state === "waiting",
    )!;
    await director.command({ ...context, action: "launch", missionId: waiting.id });
    await finish(waiting.id);
    return waiting.id;
  };
  await expect(director.command({ ...context, action: "status" })).rejects.toThrow("Active");
  await director.control({ ...context, action: "enable" });
  await launch("luna", "a.txt");
  const sol = await launch("sol", "b.txt");
  await director.command({
    ...context,
    action: "retry",
    missionId: sol,
    correction: "Relis le résultat.",
  });
  await finish(sol);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[0][0]).toMatchObject({
    autoArchive: false,
    labels: { "paseo.director.id": context.agentId },
  });
  expect(create.mock.calls[0][0]).not.toHaveProperty("parent");
  expect(
    send.mock.calls.filter(
      ([id, prompt]) => id === context.agentId && prompt.includes("Contrôle effectué."),
    ),
  ).toHaveLength(3);
  expect(await director.command({ ...context, action: "status" })).toMatchObject({
    missions: [{ state: "done", usage: { inputTokens: 10 } }, { state: "done" }],
  });
});

test("Director checks approval server-side and deduplicates concurrent approval", async () => {
  const { director, context, mission, create } = directorFixture();
  await director.control({ ...context, action: "enable" });
  await expect(
    director.command({
      ...context,
      action: "propose",
      missions: [mission("luna", "src"), mission("sol", "src/file")],
    }),
  ).rejects.toThrow("distincts");
  await director.command({ ...context, action: "propose", missions: [mission("astra", "review")] });
  const single = (await director.status(context)).groups[0]!;
  await expect(
    director.command({ ...context, action: "launch", missionId: single.missions[0] }),
  ).rejects.toThrow("accord");
  await director.control({ ...context, action: "reject", groupId: single.id });
  await director.control({ ...context, action: "accept", groupId: single.id });
  expect(create).not.toHaveBeenCalled();
  await director.command({
    ...context,
    action: "propose",
    missions: [mission("luna", "a"), mission("sol", "b")],
  });
  const group = (await director.status(context)).groups[1]!;
  await Promise.all([
    director.control({ ...context, action: "accept", groupId: group.id }),
    director.control({ ...context, action: "accept", groupId: group.id }),
  ]);
  expect(create).toHaveBeenCalledTimes(2);
});

test("Director handles intervention, suspension and restart without replaying a mission", async () => {
  const { director, fresh, context, mission, create, agents, send, hookAgent } = directorFixture();
  await director.message({ agent: hookAgent(context.agentId), text: "Pilote ce projet." });
  expect(await director.status(context)).toMatchObject({ suggested: true, enabled: false });
  await director.control({ ...context, action: "enable" });
  await director.command({ ...context, action: "propose", missions: [mission("sol", "a")] });
  const id = (await director.status(context)).missions[0]!.id;
  await director.command({ ...context, action: "launch", missionId: id });
  await director.status({ ...context, agentId: id });
  expect((await director.status(context)).missions[0]!.state).toBe("running");
  await director.message({ agent: hookAgent(id), text: "Je prends la suite.", messageId: "user" });
  expect((await director.status(context)).missions[0]!.state).toBe("manual");
  agents.get(id)!.activeTurn = null;
  await director.control({ ...context, agentId: id, action: "resume" });
  await director.command({
    ...context,
    action: "retry",
    missionId: id,
    correction: "Vérifie encore.",
  });
  agents.get(id)!.activeTurn = null;
  const restarted = fresh();
  expect((await restarted.status(context)).missions[0]!.state).toBe("attention");
  expect(create).toHaveBeenCalledOnce();
  expect(send.mock.calls.filter(([agentId]) => agentId === id)).toHaveLength(2);
  await restarted.archived(hookAgent(context.agentId));
  expect(await restarted.status(context)).toMatchObject({
    enabled: false,
    missions: [{ agentId: id }],
  });
});

test("Director cancels its own active mission and invalidates withdrawn group approval", async () => {
  const { director, context, mission, cancel, create } = directorFixture();
  await director.control({ ...context, action: "enable" });
  await director.command({ ...context, action: "propose", missions: [mission("luna", "a")] });
  const launched = (await director.status(context)).missions[0]!;
  await director.command({ ...context, action: "launch", missionId: launched.id });
  await director.command({ ...context, action: "stop", missionId: launched.id });
  expect(cancel).toHaveBeenCalledExactlyOnceWith(launched.id);
  await director.command({
    ...context,
    action: "propose",
    missions: [mission("luna", "a"), mission("sol", "b")],
  });
  const group = (await director.status(context)).groups[0]!;
  await director.command({ ...context, action: "stop", missionId: group.missions[0] });
  await director.control({ ...context, action: "accept", groupId: group.id });
  expect(create).toHaveBeenCalledOnce();
});
