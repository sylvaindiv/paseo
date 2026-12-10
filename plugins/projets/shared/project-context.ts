import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const id = z.string().min(1);
const target = z.object({ library: id, thingsProjectId: id });
const link = target.extend({ canWrite: z.boolean() });
const catalog = z.object({
  library: id,
  projects: z.array(z.object({ id, title: z.string(), area: z.string().optional() })),
});

export const projectContextOptions = z.object({
  includeTasks: z.boolean().optional(),
  includeCompletedTaskIds: z.boolean().optional(),
  offset: z.number().int().nonnegative().optional(),
});

const context = z.object({
  title: z.string(),
  notes: z.string(),
  folderStatus: z.enum(["available", "unlinked", "unavailable"]),
  folder: z.string().optional(),
  tasks: z
    .array(
      z.object({
        id,
        version: id,
        title: z.string(),
        section: z.string().optional(),
        notes: z.string(),
        checklist: z.array(z.object({ id, title: z.string(), done: z.boolean() })),
        startDay: z.number().optional(),
        deadline: z.number().optional(),
        someday: z.boolean(),
      }),
    )
    .optional(),
  completedTaskIds: z.array(id).optional(),
  nextOffset: z.number().int().nonnegative().optional(),
});

export const thingsProjectRead = z.object({
  projectCatalog: catalog.optional(),
  projectContext: context.optional(),
  projectStatus: z.enum(["libraryChanged", "projectUnavailable"]).optional(),
  error: z.string().optional(),
  projectEdit: z
    .object({
      id: id.optional(),
      path: z.string().optional(),
      content: z.string().optional(),
      version: id.optional(),
    })
    .optional(),
});

export const projectContextCatalog = defineRpc({
  name: "project.context.catalog.request",
  input: z.object({}),
  output: catalog,
});

export const projectContextLink = defineRpc({
  name: "project.context.link.request",
  input: z.discriminatedUnion("action", [
    z.object({ action: z.literal("read"), projectId: id }),
    z.object({ action: z.literal("write"), projectId: id, link: target.nullable() }),
    z.object({ action: z.literal("permission"), projectId: id, link: link }),
  ]),
  output: link.nullable(),
});

export const projectContextRead = defineRpc({
  name: "project.context.read.request",
  input: projectContextOptions.extend({ projectId: id }),
  output: z.discriminatedUnion("status", [
    context.extend({ status: z.literal("available"), canWrite: z.boolean() }),
    z.object({
      status: z.enum(["unlinked", "libraryChanged", "projectUnavailable", "unavailable"]),
    }),
  ]),
});

const taskFields = {
  title: z.string().trim().min(1).max(2000),
  notes: z.string().max(100_000).optional(),
};
const filename = z.string().min(1).max(255);
export const projectContextEdit = defineRpc({
  name: "project.context.edit.request",
  input: z.object({
    projectId: id,
    operation: z.discriminatedUnion("action", [
      z.object({ action: z.literal("createTask"), requestId: z.uuid(), ...taskFields }),
      z.object({
        action: z.literal("updateTask"),
        taskId: id,
        version: id,
        ...taskFields,
        title: taskFields.title.optional(),
      }),
      z.object({ action: z.literal("completeTask"), taskId: id, version: id }),
      z.object({ action: z.literal("readNote"), filename }),
      z.object({
        action: z.literal("writeNote"),
        filename,
        version: id.nullable(),
        content: z.string().max(500_000),
      }),
    ]),
  }),
  output: thingsProjectRead,
});
