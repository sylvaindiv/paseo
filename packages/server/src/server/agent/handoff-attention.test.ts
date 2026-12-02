import { expect, test } from "vitest";
import { planHandoffClosureMessage } from "@getpaseo/protocol/plan-handoff";
import type { StoredAgentRecord } from "./agent-storage.js";
import { hasStoredHandoffAttention } from "./handoff-attention.js";

const resolution = {
  behavior: "deny",
  interrupt: true,
  message: planHandoffClosureMessage("source", "plan"),
};
const source = {
  id: "source",
  requiresAttention: true,
  attentionReason: "finished",
  lastUserMessageAt: "2026-10-28T07:00:00.000Z",
  attentionTimestamp: "2026-10-28T07:02:00.000Z",
  persistence: {
    provider: "codex",
    sessionId: "source",
    metadata: {
      planHistory: [
        {
          timestamp: "2026-10-28T07:01:00.000Z",
          item: { callId: "plan", status: "completed", metadata: { resolution } },
        },
      ],
    },
  },
} as StoredAgentRecord;

test("repairs a historical handoff without dismissing later work or errors", () => {
  expect(hasStoredHandoffAttention(source)).toBe(true);
  expect(
    hasStoredHandoffAttention({ ...source, lastUserMessageAt: "2026-10-28T07:01:30.000Z" }),
  ).toBe(false);
  expect(hasStoredHandoffAttention({ ...source, attentionReason: "error" })).toBe(false);
  expect(hasStoredHandoffAttention({ ...source, persistence: null })).toBe(false);
  expect(
    hasStoredHandoffAttention({
      ...source,
      persistence: null,
      lastCompletedTurnId: "origin",
      syntheticPlanDecisions: {
        plan: {
          text: "Plan",
          permissionId: "request",
          sourceTurnId: "origin",
          resolution: { ...resolution, behavior: "deny" },
          outcome: "completed",
        },
      },
    }),
  ).toBe(true);
});
