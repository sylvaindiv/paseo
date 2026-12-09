import { getPaseoClient, useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { projectContextCatalog, projectContextLink } from "../shared/project-context.js";

export function LegacyProjectContextSettings({ host }: Pick<PluginSurfaceProps, "host">) {
  const [projectId, setProjectId] = useState("");
  const projects = useQuery({
    queryKey: ["projets", "context-paseo-projects", host.id],
    queryFn: async () => (await getPaseoClient(host.id).projects.list()).projects,
  });
  const projectOptions = useMemo(
    () => [
      { value: "", label: projects.isPending ? "Chargement…" : "Choisir…" },
      ...(projects.data ?? []).map((project, _, all) => ({
        value: project.projectId,
        label: all.some(
          (other) =>
            other.projectId !== project.projectId &&
            other.projectDisplayName === project.projectDisplayName,
        )
          ? `${project.projectDisplayName} · ${project.projectRootPath}`
          : project.projectDisplayName,
      })),
    ],
    [projects.data, projects.isPending],
  );

  return (
    <SettingsSection title="Contexte des agents" testID="projets-agent-context">
      <SettingsCard>
        <SettingsSelect
          label="Projet Paseo"
          value={projectId}
          options={projectOptions}
          onValueChange={setProjectId}
          disabled={projects.isPending || projects.isError}
          error={projects.isError ? "Projets Paseo indisponibles." : null}
          testID="projets-context-paseo"
        />
        {projectId ? (
          <ThingsProjectLink key={projectId} hostId={host.id} projectId={projectId} />
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}

export function ProjectContextSettings({
  host,
  projectId,
}: Pick<PluginSurfaceProps, "host"> & {
  projectId: string;
}) {
  return (
    <SettingsCard testID="projets-agent-context">
      <ThingsProjectLink hostId={host.id} projectId={projectId} />
    </SettingsCard>
  );
}

function ThingsProjectLink({ hostId, projectId }: { hostId: string; projectId: string }) {
  const catalogRpc = useRpc(projectContextCatalog);
  const linkRpc = useRpc(projectContextLink);
  const cache = useQueryClient();
  const catalog = useQuery({
    queryKey: ["projets", "context-things-projects", hostId],
    queryFn: () => catalogRpc({}),
    retry: false,
  });
  const linkKey = ["projets", "context-link", hostId, projectId];
  const link = useQuery({
    queryKey: linkKey,
    queryFn: () => linkRpc({ action: "read", projectId }),
  });
  const {
    mutate,
    isPending: saving,
    isError: saveFailed,
  } = useMutation({
    mutationFn: (input: ReturnType<typeof projectContextLink.input.parse>) => linkRpc(input),
    onSuccess: async (data) => {
      await cache.cancelQueries({ queryKey: linkKey });
      cache.setQueryData(linkKey, data);
    },
  });
  const library = catalog.data?.library;
  const linkedId = link.data?.thingsProjectId;
  const currentValue =
    link.data?.library === library && catalog.data?.projects.some(({ id }) => id === linkedId)
      ? linkedId!
      : "";
  let placeholder = "Choisir…";
  if (catalog.isPending || link.isPending) placeholder = "Chargement…";
  else if (linkedId && !currentValue) placeholder = "Projet indisponible";
  const thingsOptions = useMemo(
    () => [
      { value: "", label: placeholder },
      ...(catalog.data?.projects ?? []).map(({ id, title, area }) => ({
        value: id,
        label: area ? `${title} · ${area}` : title,
      })),
    ],
    [catalog.data, placeholder],
  );
  const choose = useCallback(
    (id: string) => {
      if (id && library)
        mutate({ action: "write", projectId, link: { library, thingsProjectId: id } });
    },
    [library, mutate, projectId],
  );
  const unlink = useCallback(
    () => mutate({ action: "write", projectId, link: null }),
    [mutate, projectId],
  );
  const changePermission = useCallback(
    (canWrite: boolean) => {
      if (link.data) mutate({ action: "permission", projectId, link: { ...link.data, canWrite } });
    },
    [link.data, mutate, projectId],
  );
  let error = null;
  if (saveFailed) error = "Enregistrement impossible.";
  else if (link.isError) error = "Lien indisponible.";
  else if (catalog.isError) error = "Things Local indisponible.";

  return (
    <>
      <SettingsSelect
        label="Projet Things Local"
        hint="Les agents peuvent consulter ses tâches et son dossier lié."
        value={currentValue}
        options={thingsOptions}
        onValueChange={choose}
        disabled={!library || !link.isSuccess || saving}
        error={error}
        testID="projets-context-things"
      />
      {currentValue ? (
        <SettingsSwitch
          label="Autoriser les modifications"
          hint="Tâches Things Local et notes Markdown du dossier lié."
          value={link.data?.canWrite ?? false}
          onValueChange={changePermission}
          disabled={saving}
          testID="projets-context-write"
        />
      ) : null}
      {linkedId ? (
        <SettingsAction
          label="Lien Things Local"
          actionLabel="Dissocier"
          onPress={unlink}
          disabled={saving}
          testID="projets-context-unlink"
        />
      ) : null}
    </>
  );
}
