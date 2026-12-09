import { test, expect, type Page } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { clickNewTerminal } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { getServerId } from "../support/helpers/server-id";
import { projectEquivalenceViewKey } from "../support/helpers/project-view-key";
import { selectSidebarStatusGrouping } from "../support/helpers/sidebar";
import { waitForSidebarHydration } from "../support/helpers/workspace-ui";

// In project grouping, workspaces show the conversations that need attention,
// are working, or have focus.

function workspaceRow(page: Page, workspaceId: string) {
  return page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspaceId}`);
}

function projectRow(page: Page, projectKey: string) {
  return page.getByTestId(`sidebar-project-row-${projectEquivalenceViewKey(projectKey)}`);
}

function projectNewWorktreeIcon(page: Page, projectKey: string) {
  return page.getByTestId(`sidebar-project-new-worktree-${projectEquivalenceViewKey(projectKey)}`);
}

function readTestIds(elements: Element[]): Array<string | null> {
  return elements.map((element) => element.getAttribute("data-testid"));
}

async function seedSecondWorkspace(seeded: SeededWorkspace, title: string): Promise<string> {
  const created = await seeded.client.createWorkspace({
    source: { kind: "directory", path: seeded.repoPath, projectId: seeded.projectId },
    title,
  });
  if (!created.workspace) {
    throw new Error(created.error ?? `Failed to create second workspace for ${seeded.projectId}`);
  }
  return created.workspace.id;
}

test.describe("Model B sidebar shape", () => {
  test.describe.configure({ timeout: 180_000 });

  test("git and non-git projects both render as expandable parents, both show a per-row New workspace icon, and the global button covers both", async ({
    page,
  }) => {
    const gitProject = await seedWorkspace({ repoPrefix: "model-b-git-" });
    const nonGitProject = await seedWorkspace({ repoPrefix: "model-b-nongit-", git: false });

    try {
      const gitSecondId = await seedSecondWorkspace(gitProject, "Git second");
      const nonGitSecondId = await seedSecondWorkspace(nonGitProject, "Non-git second");

      await gotoAppShell(page);
      await waitForSidebarHydration(page);

      // Both projects are expandable parents — the non-git one is NOT flattened
      // into a bare workspace link.
      await expect(projectRow(page, gitProject.projectKey)).toBeVisible({ timeout: 30_000 });
      await expect(projectRow(page, nonGitProject.projectKey)).toBeVisible({ timeout: 30_000 });

      // Each parent shows both of its workspace rows underneath.
      await expect(workspaceRow(page, gitProject.workspaceId)).toBeVisible({ timeout: 30_000 });
      await expect(workspaceRow(page, gitSecondId)).toBeVisible({ timeout: 30_000 });
      await expect(workspaceRow(page, nonGitProject.workspaceId)).toBeVisible({ timeout: 30_000 });
      await expect(workspaceRow(page, nonGitSecondId)).toBeVisible({ timeout: 30_000 });

      // Both projects show a per-row New workspace icon (revealed on hover): the
      // git project can branch off a worktree, and the non-git project can add
      // another workspace because the host supports workspaceMultiplicity.
      await projectRow(page, gitProject.projectKey).hover();
      await expect(projectNewWorktreeIcon(page, gitProject.projectKey)).toBeVisible({
        timeout: 30_000,
      });
      await projectRow(page, nonGitProject.projectKey).hover();
      await expect(projectNewWorktreeIcon(page, nonGitProject.projectKey)).toBeVisible({
        timeout: 30_000,
      });

      // The global new-workspace button is the universal entry — present for both
      // kinds regardless of their per-row affordance.
      await expect(page.getByTestId("sidebar-global-new-workspace")).toBeVisible({
        timeout: 30_000,
      });
    } finally {
      await gitProject.cleanup();
      await nonGitProject.cleanup();
    }
  });

  test("workspace conversations follow activity, unread replies and focus", async ({ page }) => {
    const seeded = await seedWorkspace({ repoPrefix: "model-b-conversations-" });

    try {
      const { client, repoPath, workspaceId } = seeded;
      const seedAgent = async (title: string, model = "e2e-fast-stream") => {
        const agent = await client.createAgent({
          provider: "mock",
          cwd: repoPath,
          workspaceId,
          title,
          modeId: "load-test",
          model,
        });
        await client.waitForAgentUpsert(agent.id, (snapshot) => snapshot.status === "idle", 30_000);
        return agent.id;
      };
      const idle = await seedAgent("Inactive conversation");
      const running = await seedAgent("Conversation in progress", "one-minute-stream");
      const unread = await seedAgent("Finished conversation");
      const permission = await seedAgent("Conversation awaiting approval", "ten-second-stream");
      const otherWorkspaceId = await seedSecondWorkspace(seeded, "Other workspace");

      await openAgentRoute(page, { workspaceId, agentId: idle });
      await waitForSidebarHydration(page);
      await expect(
        page.getByTestId(`workspace-tab-agent_${idle}`).filter({ visible: true }),
      ).toBeVisible();
      await clickNewTerminal(page);
      await expect(
        page.locator('[data-testid^="workspace-tab-terminal_"]').filter({ visible: true }).first(),
      ).toBeVisible();

      await client.sendAgentMessage(unread, "Finish this response.");
      await client.waitForFinish(unread, 20_000);
      await client.sendAgentMessage(running, "Stay busy.");

      const sidebar = page.getByTestId("sidebar-project-workspace-list-scroll");
      const list = sidebar.getByTestId(
        `sidebar-workspace-conversations-${getServerId()}:${workspaceId}`,
      );
      const row = (agentId: string) => list.getByTestId(`sidebar-agent-row-${agentId}`);
      const tab = (agentId: string) =>
        page.getByTestId(`workspace-tab-agent_${agentId}`).filter({ visible: true });
      const workspace = workspaceRow(page, workspaceId);

      await expect(workspace).toContainText(seeded.workspaceName);
      await expect(list.getByRole("button")).toHaveCount(2);
      await expect(row(running)).toBeVisible();
      await expect(row(unread)).toBeVisible();
      await expect(row(idle)).toHaveCount(0);
      await expect(workspace.getByTestId("workspace-status-indicator-attention")).toBeVisible();
      const tabIds = await page
        .locator('[data-testid^="workspace-tab-agent_"]:visible')
        .evaluateAll(readTestIds);
      const conversationsInTabOrder = tabIds
        .filter(
          (id) => id === `workspace-tab-agent_${running}` || id === `workspace-tab-agent_${unread}`,
        )
        .map((id) => id?.replace("workspace-tab-agent_", "sidebar-agent-row-"));
      await expect
        .poll(() => list.getByRole("button").evaluateAll(readTestIds))
        .toEqual(conversationsInTabOrder);
      await expect(sidebar.locator('[data-testid^="workspace-tab-"]')).toHaveCount(0);
      await expect(sidebar.locator('[data-testid^="sidebar-terminal-row-"]')).toHaveCount(0);

      await workspaceRow(page, otherWorkspaceId).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/${otherWorkspaceId}$`));
      await expect(row(running)).toBeVisible();
      await expect(row(unread)).toBeVisible();
      await expect(row(unread)).toHaveAttribute("aria-selected", "false");

      await row(unread).click();
      await expect(tab(unread)).toHaveAttribute("aria-selected", "true");
      await expect(row(unread)).toHaveAttribute("aria-selected", "true");
      await expect(row(unread).getByTestId("workspace-status-indicator-done")).toBeVisible();
      await expect(workspace.getByTestId("workspace-status-indicator-running")).toBeVisible();

      await tab(idle).click();
      await expect(row(unread)).toHaveCount(0);
      await expect(tab(unread)).toBeVisible();

      await client.sendAgentMessage(permission, "Emit synthetic plan approval.");
      expect((await client.waitForFinish(permission, 15_000)).status).toBe("permission");
      await expect(workspace.getByTestId("workspace-status-indicator-needs_input")).toBeVisible();
      await row(permission).click();
      await expect(tab(permission)).toHaveAttribute("aria-selected", "true");
      await expect(row(permission)).toHaveAttribute("aria-selected", "true");

      await client.setWorkspacePinned(workspaceId, true);
      await expect(
        sidebar.getByTestId("sidebar-pinned-section").getByTestId(`sidebar-agent-row-${running}`),
      ).toBeVisible();

      await workspaceRow(page, otherWorkspaceId).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/${otherWorkspaceId}$`));
      await expect(row(running)).toBeVisible();
      await expect(row(permission)).toHaveAttribute("aria-selected", "false");
      await expect(row(unread)).toHaveCount(0);
    } finally {
      await seeded.cleanup();
    }
  });

  test("status grouping shows only workspace rows and moves a single row when its status changes", async ({
    page,
  }) => {
    const idleProject = await seedWorkspace({ repoPrefix: "model-b-status-idle-" });
    const activeMock = await seedMockAgentWorkspace({
      repoPrefix: "model-b-status-active-",
      title: "Working workspace",
      initialPrompt: "stay busy",
      model: "one-minute-stream",
    });

    try {
      await gotoAppShell(page);
      await waitForSidebarHydration(page);
      await expect(workspaceRow(page, idleProject.workspaceId)).toBeVisible({ timeout: 30_000 });

      // Switch to status grouping.
      await selectSidebarStatusGrouping(page);

      const sidebar = page.getByTestId("sidebar-status-list-scroll");

      // The idle workspace lands in the Done bucket; the busy mock-agent workspace
      // lands in the Working bucket. Each workspace is bucketed independently.
      await expect(page.getByTestId("sidebar-status-group-done")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("sidebar-status-group-running")).toBeVisible({
        timeout: 60_000,
      });
      await expect(workspaceRow(page, idleProject.workspaceId).first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(workspaceRow(page, activeMock.workspaceId).first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(workspaceRow(page, idleProject.workspaceId).first()).toHaveAccessibleName(
        `${idleProject.projectDisplayName}, ${idleProject.workspaceName}`,
      );
      await expect(workspaceRow(page, activeMock.workspaceId).first()).toHaveAccessibleName(
        /Working$/,
      );

      // Only workspace rows are shown — no tab/agent/terminal leaves leak into
      // the status view.
      await expect(sidebar.locator('[data-testid^="workspace-tab-"]')).toHaveCount(0);
      await expect(sidebar.locator('[data-testid^="sidebar-agent-row-"]')).toHaveCount(0);

      // Status mode drops the project grouping, so each row leads its subtitle
      // with the project's icon to keep projects distinguishable.
      for (const workspaceId of [idleProject.workspaceId, activeMock.workspaceId]) {
        await expect(
          page.getByTestId(`sidebar-row-project-icon-${getServerId()}:${workspaceId}`).first(),
        ).toBeVisible({ timeout: 60_000 });
      }

      // The busy workspace is grouped under Working, the idle one under Done:
      // changing one workspace's status moved only that row.
      const workingRows = page.getByTestId("sidebar-status-group-rows-running");
      const doneRows = page.getByTestId("sidebar-status-group-rows-done");
      await expect(
        workingRows.getByTestId(`sidebar-workspace-row-${getServerId()}:${activeMock.workspaceId}`),
      ).toBeVisible({ timeout: 60_000 });
      await expect(
        doneRows.getByTestId(`sidebar-workspace-row-${getServerId()}:${idleProject.workspaceId}`),
      ).toBeVisible({ timeout: 30_000 });
      // The busy workspace is NOT also sitting in the Done bucket — only its own
      // row moved.
      await expect(
        doneRows.getByTestId(`sidebar-workspace-row-${getServerId()}:${activeMock.workspaceId}`),
      ).toHaveCount(0);
    } finally {
      await idleProject.cleanup();
      await activeMock.cleanup();
    }
  });
});
