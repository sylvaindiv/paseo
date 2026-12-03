import { expect, test } from "../support/fixtures";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace } from "../support/helpers/seed-client";
import {
  ensureExplorerSidebar,
  openFilesPanel,
  waitForWorkspaceTabsVisible,
} from "../support/helpers/workspace-tabs";

function explorerSidebar(page: Parameters<typeof ensureExplorerSidebar>[0]) {
  return page.getByTestId("workspace-explorer-sidebar").filter({ visible: true });
}

async function expectExplorerActiveTabForeground(
  page: Parameters<typeof ensureExplorerSidebar>[0],
) {
  await openFilesPanel(page);
  const main = page.getByTestId("workspace-pane-main");
  await main.hover();
  const activeMainLabel = main
    .getByTestId("workspace-tabs-row")
    .locator('[aria-selected="true"]')
    .getByText("New tab", { exact: true });
  const foreground = await activeMainLabel.evaluate((element) => getComputedStyle(element).color);
  const activeFiles = explorerSidebar(page).getByTestId("workspace-tab-files");
  await expect(activeFiles).toHaveAttribute("aria-selected", "true");
  await expect(activeFiles.getByText("Files", { exact: true })).toHaveCSS("color", foreground);
}

test.describe("Explorer sidebar", () => {
  test("starts with Files and Changes, switches views, and toggles without changing main", async ({
    page,
  }) => {
    const workspace = await seedWorkspace({ repoPrefix: "explorer-sidebar-defaults-" });

    try {
      await gotoWorkspace(page, workspace.workspaceId);
      await waitForWorkspaceTabsVisible(page);
      const mainTabsBefore = await page
        .getByTestId("workspace-pane-main")
        .locator('[data-testid^="workspace-tab-"]')
        .count();

      const explorer = await ensureExplorerSidebar(page);
      await expect(explorer.getByTestId("workspace-tab-files")).toBeVisible();
      await expect(explorer.getByTestId("workspace-tab-changes_tree")).toBeVisible();
      await expect(explorer.getByTestId("workspace-new-tab-button")).toHaveCount(0);
      const files = await explorer.getByTestId("workspace-tab-files").boundingBox();
      const changes = await explorer.getByTestId("workspace-tab-changes_tree").boundingBox();
      expect(Math.abs(files!.width - changes!.width)).toBeLessThan(1);
      await explorer.getByTestId("explorer-terminal-add").click();
      const addedShell = explorer.getByRole("tab", { name: "Shell 2", exact: true });
      await expect(addedShell).toHaveAttribute("aria-selected", "true");
      await explorer.getByTestId("explorer-shell-tab").click();
      await expect(addedShell).toHaveAttribute("aria-selected", "false");

      await expectExplorerActiveTabForeground(page);
      await expect(explorer.getByTestId("file-explorer-tree-scroll")).toBeVisible();
      for (const testId of ["explorer-upper-surface", "explorer-terminal-surface"]) {
        const surface = explorer.getByTestId(testId);
        await expect(surface).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        await expect(surface).toHaveCSS("box-shadow", "none");
      }
      await expect(explorer.getByTestId("files-pane-header")).toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );

      await explorer.getByTestId("workspace-tab-changes_tree").click();
      await expect(explorer.getByTestId("changes-tree-panel")).toBeVisible();
      await expect(explorer.getByTestId("changes-tree-panel")).toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
      for (const testId of ["changes-repository-header", "changes-header"]) {
        await expect(explorer.getByTestId(testId)).toHaveCSS(
          "background-color",
          "rgba(0, 0, 0, 0)",
        );
      }
      const artifacts = resolve(process.cwd(), ".artifacts");
      mkdirSync(artifacts, { recursive: true });
      await page.screenshot({ path: resolve(artifacts, "right-dock-light.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.screenshot({ path: resolve(artifacts, "right-dock-dark.png") });

      await page.getByTestId("workspace-explorer-toggle").first().click();
      await expect(explorerSidebar(page)).toHaveCount(0);
      await expect(
        page.getByTestId("workspace-pane-main").locator('[data-testid^="workspace-tab-"]'),
      ).toHaveCount(mainTabsBefore);
    } finally {
      await workspace.cleanup();
    }
  });
});
