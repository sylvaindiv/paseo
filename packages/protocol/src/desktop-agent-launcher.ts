import { z } from "zod";

export const AgentLauncherSettingsSchema = z.object({
  project: z.object({ serverId: z.string().min(1), projectId: z.string().min(1) }).nullable(),
  isolation: z.enum(["local", "worktree"]),
  model: z.string().min(1),
  effort: z.string(),
  fast: z.boolean(),
  plan: z.boolean(),
});

export type AgentLauncherSettings = z.infer<typeof AgentLauncherSettingsSchema>;

export const DEFAULT_AGENT_LAUNCHER_SETTINGS: AgentLauncherSettings = {
  project: null,
  isolation: "local",
  model: "gpt-6.2-sol",
  effort: "low",
  fast: true,
  plan: false,
};

const AgentLauncherSettingsPatchSchema = AgentLauncherSettingsSchema.partial();

export function readAgentLauncherSettingsPatch(value: unknown): Partial<AgentLauncherSettings> {
  const result = AgentLauncherSettingsPatchSchema.safeParse(value);
  return result.success ? result.data : {};
}

export const AGENT_LAUNCHER_COMPOSER_HEIGHT = 288;
