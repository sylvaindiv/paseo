import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_AGENT_LAUNCHER_SETTINGS,
  type AgentLauncherSettings,
} from "@getpaseo/protocol/desktop-agent-launcher";
import {
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings";
import { formatThinkingOptionLabel } from "@/agent-controls/labels";
import { useDesktopSettings } from "@/desktop/settings/desktop-settings";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostProjects } from "@/projects/host-projects";
import { useHosts } from "@/runtime/host-runtime";
import { findModelByReference } from "@/provider-selection/model-catalog";

function projectKey(project: AgentLauncherSettings["project"]) {
  return project ? JSON.stringify([project.serverId, project.projectId]) : "";
}

export function AgentLauncherSection() {
  const { t } = useTranslation();
  const { settings, isLoading, isSaving, updateSettings } = useDesktopSettings();
  const launcher = settings.agentLauncher;
  const localServerId = useLocalDaemonServerId();
  const hosts = useHosts();
  const hostIds = useMemo(() => hosts.map(({ serverId }) => serverId), [hosts]);
  const projects = useHostProjects(hostIds);
  const { entries } = useProvidersSnapshot(launcher.project?.serverId ?? localServerId);
  const models =
    entries?.find((entry) => entry.provider === "codex" && entry.enabled)?.models ?? null;
  const activeModel = findModelByReference(models, launcher.model);
  const efforts = activeModel?.thinkingOptions ?? [];
  const selectedProjectKey = projectKey(launcher.project);
  const projectOptions = useMemo(() => {
    const choices: Array<{
      project: AgentLauncherSettings["project"];
      value: string;
      label: string;
    }> = [];
    for (const project of projects) {
      for (const { serverId, projectId } of project.hosts) {
        if (!projectId) continue;
        const value = { serverId, projectId };
        const hostLabel = hosts.find((host) => host.serverId === serverId)?.label;
        const label =
          hosts.length > 1 && hostLabel
            ? `${project.projectName} · ${hostLabel}`
            : project.projectName;
        choices.push({ project: value, value: projectKey(value), label });
      }
    }
    choices.sort((a, b) => a.label.localeCompare(b.label));
    choices.unshift({ project: null, value: "", label: t("desktop.agentLauncher.defaultProject") });
    if (!choices.some((option) => option.value === selectedProjectKey)) {
      choices.push({
        project: launcher.project,
        value: selectedProjectKey,
        label: t("desktop.agentLauncher.chooseProject"),
      });
    }
    return choices;
  }, [hosts, launcher.project, projects, selectedProjectKey, t]);
  const modelOptions = (models ?? []).map(({ id, label }) => ({ label, value: id }));
  if (!activeModel) {
    modelOptions.unshift({
      value: launcher.model,
      label:
        launcher.model === DEFAULT_AGENT_LAUNCHER_SETTINGS.model ? "GPT-6.2 Sol" : launcher.model,
    });
  }
  const effortOptions = efforts.map((effort) => ({
    label: formatThinkingOptionLabel(effort),
    value: effort.id,
  }));
  if (!effortOptions.some((option) => option.value === launcher.effort)) {
    effortOptions.unshift({ value: launcher.effort, label: launcher.effort });
  }
  const disabled = isLoading || isSaving;
  const save = useCallback(
    (patch: Partial<AgentLauncherSettings>) => {
      void updateSettings({ agentLauncher: patch }).catch(() => undefined);
    },
    [updateSettings],
  );
  const chooseProject = useCallback(
    (value: string) => {
      const option = projectOptions.find((entry) => entry.value === value);
      if (option) save({ project: option.project });
    },
    [projectOptions, save],
  );
  const chooseModel = useCallback(
    (id: string) => {
      const model = findModelByReference(models, id);
      if (!model) return;
      const options = model.thinkingOptions ?? [];
      const effort = options.some((option) => option.id === launcher.effort)
        ? launcher.effort
        : (model.defaultThinkingOptionId ?? options[0]?.id ?? "");
      save({ model: model.id, effort });
    },
    [launcher.effort, models, save],
  );
  const chooseIsolation = useCallback(
    (isolation: AgentLauncherSettings["isolation"]) => save({ isolation }),
    [save],
  );
  const chooseEffort = useCallback((effort: string) => save({ effort }), [save]);
  const chooseFast = useCallback((fast: boolean) => save({ fast }), [save]);
  const choosePlan = useCallback((plan: boolean) => save({ plan }), [save]);

  return (
    <SettingsSection title={t("desktop.agentLauncher.title")}>
      <SettingsCard testID="agent-launcher-settings">
        <SettingsSelect
          label={t("desktop.agentLauncher.project")}
          value={selectedProjectKey}
          options={projectOptions}
          disabled={disabled}
          onValueChange={chooseProject}
        />
        <SettingsSelect
          label={t("newWorkspace.isolation.label")}
          value={launcher.isolation}
          options={[
            { value: "local", label: t("newWorkspace.isolation.local") },
            { value: "worktree", label: t("newWorkspace.isolation.newWorktree") },
          ]}
          disabled={disabled}
          onValueChange={chooseIsolation}
        />
        <SettingsSelect
          label={t("desktop.agentLauncher.model")}
          value={activeModel?.id ?? launcher.model}
          options={modelOptions}
          disabled={disabled || !models?.length}
          onValueChange={chooseModel}
        />
        <SettingsSelect
          label={t("desktop.agentLauncher.effort")}
          value={launcher.effort}
          options={effortOptions}
          disabled={disabled || !efforts.length}
          onValueChange={chooseEffort}
        />
        <SettingsSwitch
          label="Fast"
          value={launcher.fast}
          disabled={disabled}
          onValueChange={chooseFast}
        />
        <SettingsSwitch
          label="Plan"
          value={launcher.plan}
          disabled={disabled}
          onValueChange={choosePlan}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
