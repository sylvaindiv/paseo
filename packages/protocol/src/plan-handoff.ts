import type { AgentPermissionResponse } from "./agent-types.js";

export const PLAN_HANDOFF_ACTION_ID = "paseo.workflow.handoff";

export function planHandoffClosureMessage(workflowId: string, callId: string): string {
  return `Workflow ${workflowId}: handoff ${callId}; stop without implementation.`;
}

export function isPlanHandoffClosure(callId: string, resolution: unknown): boolean {
  if (!resolution || typeof resolution !== "object") return false;
  const response = resolution as Partial<AgentPermissionResponse>;
  return (
    response.behavior === "deny" &&
    response.interrupt === true &&
    typeof response.message === "string" &&
    response.message.startsWith("Workflow ") &&
    response.message.endsWith(`: handoff ${callId}; stop without implementation.`)
  );
}
