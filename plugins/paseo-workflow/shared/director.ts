import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const directorContext = z.object({ workspaceId: z.string(), agentId: z.string() });
export const missionBrief = z.object({
  title: z.string().trim().min(1).max(120),
  profileId: z.string().min(1),
  objective: z.string().trim().min(1).max(4000),
  files: z.array(z.string().trim().min(1)),
  constraints: z.string().max(2000),
  acceptance: z.string().trim().min(1).max(2000),
});
export const directorMission = missionBrief.extend({
  id: z.uuid(),
  agentId: z.string().optional(),
  model: z.string(),
  config: z.object({
    provider: z.string(),
    modeId: z.string().optional(),
    thinkingOptionId: z.string().optional(),
    featureValues: z.record(z.string(), z.json()).optional(),
  }),
  state: z.enum(["waiting", "starting", "running", "done", "manual", "attention", "stopped"]),
  messageId: z.string().optional(),
  report: z.string().optional(),
  usage: z.json().optional(),
  notificationId: z.uuid().optional(),
});
export const directorGroup = z.object({
  id: z.uuid(),
  decision: z.enum(["pending", "accepted", "rejected"]),
  missions: z.array(z.uuid()),
});
export const directorState = z.object({
  workspaceId: z.string(),
  enabled: z.boolean(),
  suggested: z.boolean().optional(),
  missions: z.array(directorMission),
  groups: z.array(directorGroup),
});
export const directorStatus = z.object({
  enabled: z.boolean(),
  suggested: z.boolean().optional(),
  manual: z.boolean().optional(),
  managed: z.boolean().optional(),
  missions: z.array(
    directorMission
      .pick({
        id: true,
        agentId: true,
        title: true,
        model: true,
        state: true,
        files: true,
      })
      .extend({ effort: z.string().optional() }),
  ),
  groups: z.array(directorGroup),
});
export const directorStatusRpc = defineRpc({
  name: "workflow.director.status.request",
  input: directorContext,
  output: directorStatus,
});

export const directorControlRpc = defineRpc({
  name: "workflow.director.control.request",
  input: directorContext.extend({
    action: z.enum(["enable", "disable", "accept", "reject", "resume"]),
    groupId: z.uuid().optional(),
  }),
  output: directorStatus,
});

export const directorCommandRpc = defineRpc({
  name: "workflow.director.command.request",
  input: directorContext.extend({
    action: z.enum(["profiles", "propose", "status", "launch", "retry", "stop"]),
    missions: z.array(missionBrief).min(1).optional(),
    missionId: z.uuid().optional(),
    correction: z.string().trim().min(1).max(3000).optional(),
  }),
  output: z.json(),
});
