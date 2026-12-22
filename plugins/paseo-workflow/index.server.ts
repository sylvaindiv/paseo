import { Director, directorSettings } from "./server/director";
import { directorCommandRpc, directorControlRpc, directorStatusRpc } from "./shared/director";
import { captureRpc, captureSettings } from "./shared/desktop-capture";
import { captureRuntime } from "./server/desktop-capture";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { isCoachAgent } from "@getpaseo/protocol/agent-labels";
import {
  installRpc,
  reviewRpc,
  handoffRpc,
  handoffToProfileRpc,
  prepareRpc,
  enqueueRpc,
  statusRpc,
  handedOffPlansRpc,
} from "./shared/rpc";
import { profileId } from "./shared/profiles";
import { installProfiles } from "./server/install";
import { workflowSettings } from "./server/state";
import { runtime, prepareAgent } from "./server/runtime";
import type { PaseoApi } from "./server/types";

export default function contribute(server: PluginServerContext) {
  registerDirector(server);
  const settings = server.registerSettings(workflowSettings);
  // COMPAT(workflow-server-settings): added in v0.8.0, remove after 2027-09-13.
  if (!settings) throw new Error("Update the Paseo host to use the plan workflow plugin.");
  const createCapture = captureRuntime(server.registerSettings(captureSettings));
  server.handle(captureRpc, (input, { paseo }) => createCapture(input, paseo));
  let controller: ReturnType<typeof runtime> | undefined;
  const workflow = (paseo: PaseoApi) => (controller ??= runtime(paseo, settings));
  server.handle(installRpc, async (_, { paseo }) => ({
    type: "workflow.profiles.install.response" as const,
    count: (await installProfiles(paseo.config)).config.agentProfiles?.length ?? 0,
  }));
  server.handle(reviewRpc, async (input, { paseo }) => ({
    type: "workflow.plan.review.response" as const,
    ...(await workflow(paseo).review(input, "manual")),
  }));
  server.handle(prepareRpc, async (input, { paseo }) => ({
    type: "workflow.handoff.prepare.response" as const,
    ...(await workflow(paseo).prepareHandoff(input)),
  }));
  server.handle(handoffRpc, async ({ selection: _ignored, ...context }, { paseo }) => ({
    type: "workflow.plan.handoff.response" as const,
    ...(await workflow(paseo).handoff(context)),
  }));
  server.handle(
    handoffToProfileRpc,
    async ({ profileId: selectedProfileId, ...context }, { paseo }) => ({
      type: "workflow.plan.handoff_to_profile.response" as const,
      ...(await workflow(paseo).handoff(context, selectedProfileId)),
    }),
  );
  server.handle(enqueueRpc, async (input, { paseo }) => ({
    type: "workflow.handoff.enqueue.response" as const,
    ...(await workflow(paseo).enqueueHandoff(input)),
  }));
  server.handle(handedOffPlansRpc, async ({ workspaceId }, { paseo }) => {
    const saved = await settings.read();
    if (saved.status === "invalid") throw new Error(saved.error);
    const agents = new Map<string, ReturnType<ReturnType<typeof paseo.agents.ref>["refresh"]>>();
    function getAgent(id: string) {
      const current = agents.get(id);
      if (current) return current;
      const snapshot = paseo.agents.ref(id).refresh();
      agents.set(id, snapshot);
      return snapshot;
    }
    const plans = await Promise.all(
      Object.values(saved.values.workflows)
        .filter((entry) => entry.workspaceId === workspaceId)
        .flatMap((entry) => Object.values(entry.plans))
        .map(async ({ context, handoff }) => {
          if (
            context.workspaceId !== workspaceId ||
            handoff?.phase !== "running" ||
            !handoff.agentId ||
            handoff.agentId === context.agentId
          )
            return null;
          const [source, recipient] = await Promise.all([
            getAgent(context.agentId),
            getAgent(handoff.agentId),
          ]);
          if (
            source?.agent.workspaceId !== workspaceId ||
            recipient?.agent.workspaceId !== workspaceId ||
            source.agent.activeTurn ||
            source.agent.pendingPermissions.some((permission) => permission.kind === "plan") ||
            (source.agent.lastUserMessageAt &&
              Date.parse(source.agent.lastUserMessageAt) >= Date.parse(recipient.agent.createdAt))
          )
            return null;
          return { agentId: context.agentId, planId: context.callId };
        }),
    );
    return { plans: plans.filter((plan) => plan !== null) };
  });
  server.handle(statusRpc, async (input, { paseo }) => ({
    type: "workflow.status.get.response" as const,
    ...(await workflow(paseo).status(input.agentId, input.workspaceId)),
  }));
  server.before("agent.create", ({ request }, { paseo, signal }) =>
    isCoachAgent(request) ? request : prepareAgent(request, paseo, signal),
  );
  server.on("agent.permission_requested", async ({ agent, request }, { paseo }) => {
    if (
      agent.labels["paseo.workflow.role"] === "executor" ||
      agent.launchProfileId !== profileId("planner") ||
      request.kind !== "plan" ||
      !request.sourcePlanCallId ||
      !agent.workspaceId
    )
      return;
    const text = request.input?.plan ?? request.metadata?.planText;
    if (typeof text !== "string") throw new Error("The pending plan has no canonical text.");
    await workflow(paseo).planRequested(
      {
        workspaceId: agent.workspaceId,
        agentId: agent.id,
        permissionRequestId: request.id,
        callId: request.sourcePlanCallId,
        text,
      },
      request.metadata?.syntheticPlan !== true,
    );
  });
  server.on("agent.permission_resolved", async ({ agent, requestId, resolution }, { paseo }) => {
    if (
      agent.labels["paseo.workflow.role"] !== "executor" &&
      agent.launchProfileId === profileId("planner") &&
      resolution.behavior === "allow"
    )
      await workflow(paseo).approved(agent.id, requestId);
  });
  server.on("agent.turn_ended", async ({ agent, outcome, turnId }, { paseo }) => {
    if (outcome.kind !== "completed") return;
    // Direct-config executors have no workflow launch profile; trust only the executor role labels.
    const roles = [
      "execution-router",
      "executor",
      "executor-trivial",
      "executor-bounded",
      "executor-diagnostic",
      "executor-complex",
      "executor-critical",
    ];
    const admitted =
      agent.launchProfileId?.startsWith("paseo-workflow-") ||
      roles.includes(agent.labels["paseo.workflow.role"] ?? "");
    if (!admitted) return;
    await workflow(paseo).turnEnded(agent.id, turnId);
  });
  return () => controller?.dispose();
}

function registerDirector(server: PluginServerContext) {
  let director: Director | undefined;
  const getDirector = (paseo: PaseoApi) => (director ??= new Director(paseo, settings));
  // COMPAT(director-user-message): hosts with older lifecycle catalogs keep the plan workflow.
  try {
    server.on("agent.user_message", (event, { paseo }) => getDirector(paseo).message(event));
  } catch (error) {
    if (error instanceof Error && error.message === "Unknown lifecycle event: agent.user_message")
      return;
    throw error;
  }
  const settings = server.registerSettings(directorSettings);
  server.handle(directorStatusRpc, (input, { paseo }) => getDirector(paseo).status(input));
  server.handle(directorControlRpc, (input, { paseo }) => getDirector(paseo).control(input));
  server.handle(directorCommandRpc, (input, { paseo }) => getDirector(paseo).command(input));
  server.on("agent.archived", ({ agent }, { paseo }) => getDirector(paseo).archived(agent));
  server.on("agent.turn_ended", async (event, { paseo }) => getDirector(paseo).turn(event));
}
