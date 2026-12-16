import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ComboboxOption as ComboboxOptionType } from "@/components/ui/combobox";
import { isWeb } from "@/constants/platform";
import { isWorkspaceArchivePending } from "@/contexts/session-workspace-upserts";
import {
  filterWorkspaceProjectsForHost,
  getHostProjectSourceDirectory,
  resolveInitialWorkspaceProject,
  type HostProjectListItem,
} from "@/projects/host-projects";
import { SIDEBAR_VIEW_STORAGE_KEY, useSidebarViewStore } from "@/stores/sidebar-view-store";
import {
  createManualProjectSelectionContextKey,
  createProjectSelectionContextKey,
  createProjectSelection,
  reconcileProjectSelection,
  resolveInitialProjectSelectionSource,
  resolveProjectSelection,
  type ProjectSelection,
  type ProjectSelectionContext,
} from "./project-selection";

const PROJECT_OPTION_PREFIX = "project:";
const NO_HIDDEN_PROJECTS: readonly string[] = [];

interface NewWorkspaceProjectPickerInput {
  selectedServerId: string;
  projects: HostProjectListItem[];
  routeProject: HostProjectListItem | null;
  routeProjectContextViewKey: string | null;
  lastActiveProject: HostProjectListItem | null;
  allowAllProjects: boolean;
  visibleProjectsFirst?: boolean;
  requireRouteProject?: boolean;
}

interface NewWorkspaceProjectPickerState {
  selectedProject: HostProjectListItem | null;
  selectedSourceDirectory: string | null;
  projectPickerOptions: ComboboxOptionType[];
  projectByOptionId: Map<string, HostProjectListItem>;
  hiddenOptionIds: ReadonlySet<string>;
  selectedProjectOptionId: string;
  projectTriggerLabel: string;
  handleSelectProjectOption: (id: string) => void;
}

function projectOptionId(projectId: string): string {
  return `${PROJECT_OPTION_PREFIX}${projectId}`;
}

function computeProjectOptionData(projects: readonly HostProjectListItem[]) {
  const projectByOptionId = new Map<string, HostProjectListItem>();
  const options = projects.map((project) => {
    const id = projectOptionId(project.viewKey);
    projectByOptionId.set(id, project);
    return { id, label: project.projectName };
  });
  return { options, projectByOptionId };
}

function resolveWorkspaceIdFromProjectWorkspaceKey(input: {
  selectedServerId: string;
  workspaceKey: string;
}): string | null {
  const prefix = `${input.selectedServerId}:`;
  return input.workspaceKey.startsWith(prefix) ? input.workspaceKey.slice(prefix.length) : null;
}

function hasPendingArchiveForProject(input: {
  selectedServerId: string;
  project: HostProjectListItem;
}): boolean {
  for (const workspaceKey of input.project.workspaceKeys) {
    const workspaceId = resolveWorkspaceIdFromProjectWorkspaceKey({
      selectedServerId: input.selectedServerId,
      workspaceKey,
    });
    if (
      workspaceId &&
      isWorkspaceArchivePending({ serverId: input.selectedServerId, workspaceId })
    ) {
      return true;
    }
  }

  return false;
}

export function useNewWorkspaceProjectPicker({
  selectedServerId,
  projects,
  routeProject,
  routeProjectContextViewKey,
  lastActiveProject,
  allowAllProjects,
  visibleProjectsFirst = false,
  requireRouteProject = false,
}: NewWorkspaceProjectPickerInput): NewWorkspaceProjectPickerState {
  const { i18n } = useTranslation();
  const language = i18n.language;
  const hiddenProjectKeys = useSidebarViewStore((state) =>
    visibleProjectsFirst ? state.hiddenProjectKeys : NO_HIDDEN_PROJECTS,
  );
  useEffect(() => {
    if (!isWeb || !visibleProjectsFirst) return;
    // The launcher stays mounted while project visibility is changed in another window.
    function syncProjectVisibility(event: StorageEvent) {
      if (event.key === SIDEBAR_VIEW_STORAGE_KEY) {
        void useSidebarViewStore.persist.rehydrate();
      }
    }
    window.addEventListener("storage", syncProjectVisibility);
    return () => window.removeEventListener("storage", syncProjectVisibility);
  }, [visibleProjectsFirst]);
  const selectableProjects = useMemo(
    () =>
      filterWorkspaceProjectsForHost({ projects, serverId: selectedServerId, allowAllProjects }),
    [allowAllProjects, projects, selectedServerId],
  );
  const initialProject = useMemo(() => {
    if (requireRouteProject) {
      return (
        selectableProjects.find((project) => project.viewKey === routeProject?.viewKey) ?? null
      );
    }
    return resolveInitialWorkspaceProject({
      routeProject,
      lastActiveProject,
      projects: selectableProjects,
      serverId: selectedServerId,
      allowAllProjects,
    });
  }, [
    allowAllProjects,
    lastActiveProject,
    requireRouteProject,
    routeProject,
    selectableProjects,
    selectedServerId,
  ]);

  const selectionContextKey = createProjectSelectionContextKey({
    selectedServerId,
    routeProjectViewKey: routeProjectContextViewKey,
    allowAllProjects,
  });
  const manualSelectionContextKey = createManualProjectSelectionContextKey({
    routeProjectViewKey: routeProjectContextViewKey,
  });
  const shouldPreserveMissingProject = useCallback(
    (project: HostProjectListItem) =>
      hasPendingArchiveForProject({
        selectedServerId,
        project,
      }),
    [selectedServerId],
  );
  const selectionContext = useMemo<ProjectSelectionContext>(
    () => ({
      contextKey: selectionContextKey,
      manualContextKey: manualSelectionContextKey,
      selectedServerId,
      initialProject,
      initialProjectSource: resolveInitialProjectSelectionSource({
        initialProject,
        routeProject,
        lastActiveProject,
      }),
      projects: selectableProjects,
      routeProject,
      lastActiveProject,
      shouldPreserveMissingProject,
    }),
    [
      initialProject,
      lastActiveProject,
      manualSelectionContextKey,
      routeProject,
      selectableProjects,
      selectedServerId,
      selectionContextKey,
      shouldPreserveMissingProject,
    ],
  );
  const [projectSelection, setProjectSelection] = useState<ProjectSelection>(() =>
    createProjectSelection(selectionContext),
  );

  useEffect(() => {
    setProjectSelection((current) => reconcileProjectSelection(current, selectionContext));
  }, [selectionContext]);

  const activeSelection =
    requireRouteProject && projectSelection.source === "initial"
      ? createProjectSelection(selectionContext)
      : reconcileProjectSelection(projectSelection, selectionContext);
  const selectedProject = resolveProjectSelection(activeSelection, selectionContext);
  const hiddenOptionIds = useMemo(
    () => new Set(hiddenProjectKeys.map(projectOptionId)),
    [hiddenProjectKeys],
  );
  const { options: projectPickerOptions, projectByOptionId } = useMemo(() => {
    if (!visibleProjectsFirst) return computeProjectOptionData(selectableProjects);
    const collator = new Intl.Collator(language, { sensitivity: "base", numeric: true });
    const sortedProjects = [...selectableProjects].sort((a, b) => {
      const byVisibility =
        Number(hiddenOptionIds.has(projectOptionId(a.viewKey))) -
        Number(hiddenOptionIds.has(projectOptionId(b.viewKey)));
      return (
        byVisibility ||
        collator.compare(a.projectName, b.projectName) ||
        a.viewKey.localeCompare(b.viewKey)
      );
    });
    return computeProjectOptionData(sortedProjects);
  }, [hiddenOptionIds, language, selectableProjects, visibleProjectsFirst]);
  const handleSelectProjectOption = useCallback(
    (id: string) => {
      const project = projectByOptionId.get(id);
      if (!project) return;
      if (
        !allowAllProjects &&
        !project.hosts.some((host) => host.worktreeSupport !== "unsupported")
      )
        return;
      setProjectSelection({
        contextKey: manualSelectionContextKey,
        project,
        originProject: project,
        source: "manual",
      });
    },
    [allowAllProjects, manualSelectionContextKey, projectByOptionId],
  );

  return {
    selectedProject,
    selectedSourceDirectory: selectedProject
      ? getHostProjectSourceDirectory(selectedProject, selectedServerId)
      : null,
    projectPickerOptions,
    projectByOptionId,
    hiddenOptionIds,
    selectedProjectOptionId: selectedProject ? projectOptionId(selectedProject.viewKey) : "",
    projectTriggerLabel: selectedProject?.projectName ?? "Choose project",
    handleSelectProjectOption,
  };
}
