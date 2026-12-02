import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const command = defineRpc({
  name: "project-bubbles.command",
  input: z.object({ showHidden: z.boolean().optional() }),
  output: z.object({
    serverId: z.string().nullable(),
    partial: z.boolean(),
    online: z.boolean(),
    projects: z.array(z.object({ id: z.string(), name: z.string(), waiting: z.number() })),
  }),
});

export const reportTabs = defineRpc({
  name: "project-bubbles.tabs",
  input: z.object({
    serverId: z.string(),
    ids: z.array(z.string().max(128)).max(5000).nullable(),
    workspaceIds: z.array(z.string().max(128)).max(5000).nullable(),
  }),
  output: z.object({}),
});
