import { randomUUID } from "node:crypto";
import { test, expect } from "../support/fixtures";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { renameModalInput, renameModalSubmit } from "../support/helpers/rename";
import type { SeedDaemonClient } from "../support/helpers/seed-client";

const MOBILE_VIEWPORT = { width: 390, height: 844 };

async function fetchAgentTitle(client: SeedDaemonClient, agentId: string): Promise<string | null> {
  const result = await client.fetchAgents({ scope: "active" });
  return result.entries.find((entry) => entry.agent.id === agentId)?.agent.title ?? null;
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
      await expect(page.getByTestId("workspace-tab-switcher-trigger")).toBeVisible({
        timeout: 30_000,
      });

      const switcher = page.getByTestId("workspace-tab-switcher-trigger");
      const tabsMenu = page.getByTestId("mobile-bar-tabs-menu");
      await switcher.click();
      await expect(tabsMenu).toBeVisible();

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
      if (!(await tabsMenu.isVisible())) await switcher.click();
      await expect(tabsMenu.getByText(renamed, { exact: true })).toBeVisible();
      await expect.poll(() => fetchAgentTitle(session.client, session.agentId)).toBe(renamed);
    } finally {
      await session.cleanup();
    }
  });

  test("keeps the bar available in Projects and Schedules and opens new tabs", async ({ page }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    const session = await seedMockAgentWorkspace({
      repoPrefix: "mobile-navigation-",
      title: "Mobile navigation",
    });
    try {
      await openAgentRoute(page, session);
      const bar = page.getByTestId("workspace-mobile-bar");
      await expect(bar).toBeVisible();
      await bar.getByTestId("mobile-bar-projects").click();
      await expect(page.getByTestId("sidebar-schedules")).toBeVisible();
      await expect(page.getByTestId("sidebar-sessions")).toHaveCount(0);
      await expect(page.getByTestId("sidebar-search")).toHaveCount(0);
      await expect(page.getByTestId("sidebar-global-new-workspace")).toHaveCount(0);
      await page.getByTestId("sidebar-schedules").click();
      await expect(page).toHaveURL(/\/schedules$/);
      await expect(bar).toBeVisible();
      await bar.getByTestId("mobile-bar-tabs").click();
      await expect(page).toHaveURL(new RegExp(`/workspace/${session.workspaceId}`));
      const tabsMenu = page.getByTestId("mobile-bar-tabs-menu");
      const newTab = tabsMenu.getByTestId("mobile-bar-new-tab");
      await expect(tabsMenu.getByRole("menuitem").last()).toBeVisible();
      await expect(newTab).toHaveText("New tab");
      await newTab.click();
      await page.getByTestId("workspace-new-tab-menu-agent").click();
      await expect(
        page.getByTestId("combined-model-selector").filter({ visible: true }),
      ).toHaveCount(1);
    } finally {
      await session.cleanup();
    }
  });
});
