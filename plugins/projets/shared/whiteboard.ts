import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const id = z
  .string()
  .regex(/^[a-z0-9-]+$/)
  .max(64);
const route = z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_.-]*(?:\?[a-zA-Z0-9=&_.~-]+)?$/);
const card = z.object({
  id,
  title: z.string().min(1),
  description: z.string().min(1),
  route: route.optional(),
  fallback: z
    .string()
    .regex(/^[a-z0-9-]+\/[a-z0-9-]+\.png$/)
    .optional(),
  example: z.boolean().optional(),
  tasks: z.array(z.string().uuid()),
  thingsTasks: z.array(z.string().min(1)).optional(),
});
const lane = z.object({
  id,
  title: z.string().min(1),
  linked: z.boolean().optional(),
  cards: z.array(card).min(1),
});

export const manifest = z
  .object({
    project: id,
    lanes: z.array(lane).min(1),
  })
  .refine(({ lanes }) => {
    const cards = lanes.flatMap((group) => group.cards);
    return (
      new Set(cards.map((entry) => entry.id)).size === cards.length &&
      new Set(lanes.map((entry) => entry.id)).size === lanes.length
    );
  }, "Les cartes et les rangées doivent avoir des identifiants uniques.");

export const capture = z.object({
  revision: z.string(),
  at: z.string(),
  image: z.string(),
  branch: z.string().optional(),
});

export const board = defineRpc({
  name: "board.read",
  input: z.object({ workspaceId: z.string(), retry: z.boolean().optional() }),
  output: z
    .object({
      workspace: z.string(),
      branch: z.string(),
      online: z.boolean(),
      lanes: z.array(
        lane.extend({
          cards: z.array(
            card.extend({
              url: z.string().optional(),
              preview: capture.optional(),
              refreshing: z.boolean().optional(),
              previewError: z.boolean().optional(),
            }),
          ),
        }),
      ),
      tasks: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          status: z.enum(["todo", "in_progress", "done"]),
        }),
      ),
    })
    .nullable(),
});
