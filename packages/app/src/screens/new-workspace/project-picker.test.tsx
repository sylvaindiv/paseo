// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { HostProjectListItem } from "@/projects/host-projects";
import { useNewWorkspaceProjectPicker } from "./project-picker";

function project(input: {
  viewKey: string;
  projectKey: string | null;
  projectId: string;
  projectName: string;
}): HostProjectListItem {
  return {
    ...input,
    projectKind: "git",
    iconWorkingDir: `/work/${input.projectId}`,
    hosts: [
      {
        serverId: "host",
        projectId: input.projectId,
        iconWorkingDir: `/work/${input.projectId}`,
        worktreeSupport: "supported",
      },
    ],
    workspaceKeys: [],
  };
}

describe("useNewWorkspaceProjectPicker", () => {
  it("waits for the quick launch project and keeps an explicit replacement", () => {
    const defaultProject = project({
      viewKey: "para",
      projectKey: null,
      projectId: "para",
      projectName: "PARA",
    });
    const lastProject = project({
      viewKey: "atelier",
      projectKey: null,
      projectId: "atelier",
      projectName: "Atelier",
    });
    const { result, rerender } = renderHook(
      ({
        available,
        requested,
      }: {
        available: HostProjectListItem[];
        requested: HostProjectListItem | null;
      }) =>
        useNewWorkspaceProjectPicker({
          selectedServerId: "host",
          projects: available,
          routeProject: requested,
          routeProjectContextViewKey: null,
          lastActiveProject: lastProject,
          allowAllProjects: true,
          visibleProjectsFirst: true,
          requireRouteProject: true,
        }),
      { initialProps: { available: [lastProject], requested: null as HostProjectListItem | null } },
    );

    expect(result.current.selectedProject).toBeNull();
    rerender({ available: [defaultProject, lastProject], requested: defaultProject });
    expect(result.current.selectedProject).toBe(defaultProject);
    expect(result.current.projectPickerOptions.map(({ label }) => label)).toEqual([
      "Atelier",
      "PARA",
    ]);

    act(() => result.current.handleSelectProjectOption("project:atelier"));
    rerender({ available: [lastProject], requested: null });
    expect(result.current.selectedProject).toBe(lastProject);
  });

  it("preserves a manual choice when the routed project hydrates", () => {
    const routePlacement = project({
      viewKey: '["host","route-local"]',
      projectKey: null,
      projectId: "route-local",
      projectName: "Route project",
    });
    const hydratedRouteProject = project({
      viewKey: "remote:github.com/acme/route",
      projectKey: "remote:github.com/acme/route",
      projectId: "route-local",
      projectName: "Route project",
    });
    const manualProject = project({
      viewKey: "remote:github.com/acme/manual",
      projectKey: "remote:github.com/acme/manual",
      projectId: "manual-local",
      projectName: "Manual project",
    });
    const { result, rerender } = renderHook(
      ({ routeProject, projects }) =>
        useNewWorkspaceProjectPicker({
          selectedServerId: "host",
          projects,
          routeProject,
          routeProjectContextViewKey: routePlacement.viewKey,
          lastActiveProject: null,
          allowAllProjects: true,
        }),
      {
        initialProps: {
          routeProject: routePlacement,
          projects: [routePlacement, manualProject],
        },
      },
    );

    const manualOption = result.current.projectPickerOptions.find(
      (option) => option.label === manualProject.projectName,
    );
    expect(manualOption).toBeDefined();
    act(() => result.current.handleSelectProjectOption(manualOption!.id));
    expect(result.current.selectedProject).toEqual(manualProject);

    rerender({
      routeProject: hydratedRouteProject,
      projects: [hydratedRouteProject, manualProject],
    });

    expect(result.current.selectedProject).toEqual(manualProject);
  });
});
