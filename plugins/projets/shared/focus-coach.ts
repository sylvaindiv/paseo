import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const focusTask = z.object({
  id: z.string(),
  projectId: z.string().optional(),
  library: z.string(),
  project: z.string(),
  title: z.string(),
  notes: z.string(),
  steps: z.array(z.string()),
  lastCompletedStep: z.string().optional(),
});
const destination = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  url: z.string(),
});
export const focusSnapshot = z.object({
  focusTask: focusTask.optional(),
  focusTasks: z.array(focusTask).max(3).optional(),
  error: z.string().optional(),
});
export const focusRead = defineRpc({
  name: "focus.read",
  input: z.object({}),
  output: focusSnapshot.extend({
    destinations: z.array(destination).optional(),
    relatedProjects: z.array(z.string()).optional(),
    otherProjects: z.array(z.string()).optional(),
  }),
});
export const focusTurn = defineRpc({
  name: "focus.turn",
  input: z.object({
    id: z.string().uuid(),
    taskId: z.string(),
    library: z.string(),
    message: z.string().trim().min(1).max(1600),
    summary: z.string().max(800),
    automatic: z.boolean(),
  }),
  output: z.object({
    message: z.string(),
    latencyMs: z.number(),
    usage: z
      .object({
        inputTokens: z.number().optional(),
        outputTokens: z.number().optional(),
        cachedInputTokens: z.number().optional(),
      })
      .optional(),
  }),
});
