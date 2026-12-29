import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const keys = z.array(z.string().max(1024)).max(5000);
const workspaceDisplaySchema = z.object({
  hiddenProjectKeys: keys,
  projectOrder: keys,
  pinnedWorkspaceOrder: keys,
  workspaceOrderByProject: z.record(z.string().max(1024), keys),
  collapsedProjectKeys: keys,
  collapsedWorkspaceGroupKeys: keys,
  collapsedPinned: z.boolean(),
  conversationsByWorkspace: z.record(z.string().max(1024), keys),
});

export type WorkspaceDisplay = z.infer<typeof workspaceDisplaySchema>;
export { workspaceDisplaySchema };

export const readWorkspaceDisplay = defineRpc({
  name: "project-bubbles.workspace-display.read",
  input: z.object({}),
  output: workspaceDisplaySchema.nullable(),
});

export const command = defineRpc({
  name: "project-bubbles.command",
  input: z.object({ showHidden: z.boolean().optional(), enableEscape: z.boolean().optional() }),
  output: z.object({
    serverId: z.string().nullable(),
    partial: z.boolean(),
    online: z.boolean(),
    escapeAvailable: z.boolean().optional(),
    projects: z.array(z.object({ id: z.string(), name: z.string(), waiting: z.number() })),
  }),
});

export const reportTabs = defineRpc({
  name: "project-bubbles.tabs",
  input: z.object({
    serverId: z.string(),
    ids: z.array(z.string().max(128)).max(5000).nullable(),
    workspaceIds: z.array(z.string().max(128)).max(5000).nullable(),
    recent: z.array(z.string().max(128)).max(5000).optional(),
    workspaceDisplay: workspaceDisplaySchema.optional(),
  }),
  output: z.object({}),
});

export const setCloseShortcut = defineRpc({
  name: "project-bubbles.close-shortcut",
  input: z.object({
    shortcut: z
      .object({
        keyCode: z.number().int().min(0).max(127),
        modifiers: z.number().int().nonnegative(),
      })
      .nullable(),
    restoring: z.boolean(),
  }),
  output: z.object({ error: z.string().nullable() }),
});
