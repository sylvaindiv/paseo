import { z } from "zod";
import { isPlanHandoffClosure } from "@getpaseo/protocol/plan-handoff";
import type { StoredAgentRecord } from "./agent-storage.js";

const planHistory = z.array(
  z.object({
    timestamp: z.iso.datetime().optional(),
    item: z.object({
      callId: z.string(),
      status: z.string(),
      metadata: z.object({ resolution: z.unknown() }).optional(),
    }),
  }),
);

export function hasStoredHandoffAttention(record: StoredAgentRecord): boolean {
  if (
    record.archivedAt ||
    !record.requiresAttention ||
    record.attentionReason !== "finished" ||
    !record.attentionTimestamp ||
    !record.lastUserMessageAt ||
    record.lastUserMessageAt > record.attentionTimestamp
  )
    return false;

  if (
    record.lastCompletedTurnId &&
    Object.entries(record.syntheticPlanDecisions ?? {}).some(
      ([callId, decision]) =>
        decision.outcome === "completed" &&
        decision.sourceTurnId === record.lastCompletedTurnId &&
        isPlanHandoffClosure(callId, decision.resolution),
    )
  )
    return true;

  // Codex persists the canonical plan alongside the native session handle.
  const parsed = planHistory.safeParse(record.persistence?.metadata?.planHistory);
  const latest = parsed.data?.at(-1);
  return Boolean(
    latest?.timestamp &&
    record.lastUserMessageAt <= latest.timestamp &&
    latest.item.status === "completed" &&
    isPlanHandoffClosure(latest.item.callId, latest.item.metadata?.resolution),
  );
}
