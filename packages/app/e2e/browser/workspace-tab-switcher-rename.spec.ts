import { randomUUID } from "node:crypto";
import { test, expect } from "../support/fixtures";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { renameModalInput, renameModalSubmit } from "../support/helpers/rename";
import { seedWorkspace, type SeedDaemonClient } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { openMobileAgentSidebar } from "../support/helpers/sidebar";
import type { Page } from "@playwright/test";

const MOBILE_VIEWPORT = { width: 390, height: 844 };

async function fetchAgentTitle(client: SeedDaemonClient, agentId: string): Promise<string | null> {
  const result = await client.fetchAgents({ scope: "active" });
  return result.entries.find((entry) => entry.agent.id === agentId)?.agent.title ?? null;
}

async function openTabsPage(page: Page) {
  const tabsPage = page.getByTestId("workspace-header-tabs-page");
  if (!(await tabsPage.isVisible())) {
    const trigger = page.getByTestId("workspace-header-tabs");
    if (!(await trigger.isVisible())) {
      await page.getByTestId("workspace-header-menu-trigger").click();
    }
    await trigger.click();
  }
  await expect(tabsPage).toBeVisible();
  return tabsPage;
}

test.describe("Workspace session rename (compact tab switcher)", () => {
  test("renames an agent session from the switcher's per-session actions menu", async ({
    page,
  }) => {
    test.setTimeout(120_000);

    await page.setViewportSize(MOBILE_VIEWPORT);
    const initialTitle = `switcher-rename-${randomUUID().slice(0, 8)}`;
    const session = await seedMockAgentWorkspace({
      repoPrefix: "workspace-switcher-rename-",
      title: initialTitle,
    });

    try {
      await openAgentRoute(page, session);
      const tabsMenu = await openTabsPage(page);

      const menuBase = `workspace-tab-menu-agent_${session.agentId}`;
      const actionsTrigger = page.getByTestId(`${menuBase}-trigger`);
      await expect(actionsTrigger).toBeVisible({ timeout: 15_000 });
      await actionsTrigger.click();

      const renameItem = page.getByTestId(`${menuBase}-rename`);
      await expect(renameItem).toBeVisible({ timeout: 10_000 });
      await renameItem.click();

      const modalPrefix = `workspace-tab-rename-modal-agent-${session.agentId}`;
      const input = renameModalInput(page, modalPrefix);
      await expect(input).toBeVisible({ timeout: 10_000 });
      await expect(input).toHaveValue(initialTitle);

      const renamed = "Renamed from the dropdown";
      await input.fill(renamed);
      await renameModalSubmit(page, modalPrefix).click();

      await expect(input).toHaveCount(0, { timeout: 15_000 });
      if (!(await tabsMenu.isVisible())) await openTabsPage(page);
      await expect(tabsMenu.getByText(renamed, { exact: true })).toBeVisible();
      await expect.poll(() => fetchAgentTitle(session.client, session.agentId)).toBe(renamed);
    } finally {
      await session.cleanup();
    }
  });

  test("opens compact workspace tabs and creates an agent from Projects", async ({ page }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.emulateMedia({ colorScheme: "light" });
    const session = await seedMockAgentWorkspace({
      repoPrefix: "mobile-navigation-",
      title: "Mobile navigation",
    });
    let otherProject: Awaited<ReturnType<typeof seedWorkspace>> | undefined;
    try {
      otherProject = await seedWorkspace({ repoPrefix: "Boutique-" });
      await openAgentRoute(page, session);
      await expect(page.getByTestId("workspace-header-menu-trigger")).toBeInViewport();
      await expect(page.getByTestId("workspace-mobile-bar")).toHaveCount(0);
      await openMobileAgentSidebar(page);
      await expect(page.getByTestId("sidebar-schedules")).toBeVisible();
      await expect(page.getByTestId("sidebar-sessions")).toHaveCount(0);
      await expect(page.getByTestId("sidebar-search")).toHaveCount(0);
      await expect(page.getByTestId("sidebar-global-new-workspace")).toHaveCount(0);
      await page.getByTestId("sidebar-schedules").click();
      await expect(page).toHaveURL(/\/schedules$/);
      await expect(page.getByTestId("workspace-mobile-bar")).toHaveCount(0);
      await openMobileAgentSidebar(page);
      const workspaceKey = `${getServerId()}:${session.workspaceId}`;
      const workspace = page.getByTestId(`sidebar-workspace-row-${workspaceKey}`);
      if (!(await workspace.isVisible())) {
        await page.getByTestId(`sidebar-project-row-${session.projectKey}`).click();
      }
      await workspace.click();
      await expect(page).toHaveURL(/\/schedules$/);
      const workspaceTabs = page.getByTestId(`sidebar-workspace-tabs-${workspaceKey}`);
      await expect(workspaceTabs.getByText("Mobile navigation", { exact: true })).toBeVisible();
      await expect(workspaceTabs.getByText("Files", { exact: true })).toHaveCount(0);
      await expect(workspaceTabs.getByText("Changes", { exact: true })).toHaveCount(0);
      const otherProjectRow = page.getByTestId(`sidebar-project-row-${otherProject.projectKey}`);
      if ((await otherProjectRow.getAttribute("aria-expanded")) === "false") {
        await otherProjectRow.click();
      }
      const projectCards = page
        .getByTestId("sidebar-project-workspace-list-scroll")
        .getByRole("group");
      await expect(projectCards).toHaveCount(2);
      const otherProjectCard = projectCards.filter({ has: otherProjectRow });
      await expect(otherProjectCard).toHaveCSS("background-color", "rgb(245, 246, 248)");
      await otherProjectRow.click();
      await expect(otherProjectRow).toHaveAttribute("aria-expanded", "false");
      await expect(otherProjectCard).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(projectCards.filter({ has: workspace })).toHaveCSS(
        "background-color",
        "rgb(245, 246, 248)",
      );
      const captureDir = process.env.PASEO_PROJECT_NAV_CAPTURES;
      if (captureDir) {
        await page.mouse.move(MOBILE_VIEWPORT.width - 1, MOBILE_VIEWPORT.height - 1);
        await page.screenshot({ path: `${captureDir}/projets-onglets.png` });
      }

      await page.getByTestId(`sidebar-workspace-new-tab-${workspaceKey}`).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/${session.workspaceId}`));
      await expect(
        page.getByTestId("combined-model-selector").filter({ visible: true }),
      ).toHaveCount(1);
      await page.getByTestId("workspace-header-menu-trigger").click();
      await expect(page.getByTestId("workspace-header-scripts")).toBeInViewport();
      await expect(page.getByTestId("workspace-header-browser-links")).toBeInViewport();
      await expect(page.getByTestId("workspace-todos-toggle")).toHaveCount(0);
      await expect(page.getByTestId("workspace-history-trigger")).toHaveCount(0);
      await expect(page.getByTestId("workspace-explorer-toggle")).toHaveCount(0);
      await expect(page.getByTestId("workspace-header-history")).toBeInViewport();
      const changesAction = page.getByTestId("workspace-header-explorer");
      await expect(changesAction).toHaveText("Changes");
      if (captureDir) await page.screenshot({ path: `${captureDir}/actions-workspace.png` });
      await changesAction.click();
      await expect(page.getByTestId("explorer-tab-changes")).toBeInViewport({ ratio: 1 });
      await page.getByTestId("explorer-close").click();
      await expect(page.getByTestId("explorer-header")).not.toBeInViewport();
      await openMobileAgentSidebar(page);
      const createWorkspace = page.getByTestId(
        `sidebar-project-new-workspace-row-${session.projectKey}`,
      );
      await expect(createWorkspace).toBeVisible();
      await createWorkspace.click();
      await expect(page).toHaveURL(/\/new(?:\?|$)/);
      await expect(page.getByTestId("new-workspace-project-picker-trigger")).toContainText(
        session.projectDisplayName,
      );
      if (captureDir) {
        await expect(page.getByTestId("sidebar-close")).not.toBeInViewport();
        await page.screenshot({ path: `${captureDir}/nouveau-workspace.png` });
      }
    } finally {
      await otherProject?.cleanup();
      await session.cleanup();
    }
  });
});
