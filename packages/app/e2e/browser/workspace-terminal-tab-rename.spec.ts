import { test, expect, type Page } from "../support/fixtures";
import { createMockIdleAgent } from "../support/helpers/archive-tab";
import { clickNewTerminal, gotoWorkspace } from "../support/helpers/launcher";
import { renameModalInput, renameModalSubmit } from "../support/helpers/rename";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { navigateToTerminal } from "../support/helpers/terminal-perf";

async function fetchTerminalTitle(
  workspace: SeededWorkspace,
  terminalId: string,
): Promise<string | null> {
  const result = await workspace.client.listTerminals(workspace.repoPath, undefined, {
    workspaceId: workspace.workspaceId,
  });
  const terminal = result.terminals.find((entry) => entry.id === terminalId);
  return terminal?.title ?? null;
}

async function waitForCreatedTerminalId(workspace: SeededWorkspace): Promise<string> {
  await expect
    .poll(
      async () => {
        const result = await workspace.client.listTerminals(workspace.repoPath, undefined, {
          workspaceId: workspace.workspaceId,
        });
        return result.terminals.map((entry) => entry.id);
      },
      { timeout: 30_000 },
    )
    .toHaveLength(1);
  const result = await workspace.client.listTerminals(workspace.repoPath, undefined, {
    workspaceId: workspace.workspaceId,
  });
  const terminal = result.terminals[0];
  if (!terminal) {
    throw new Error("Expected one created terminal");
  }
  return terminal.id;
}

async function cleanupTerminal(
  workspace: SeededWorkspace,
  terminalId: string | null,
): Promise<void> {
  if (terminalId) {
    await workspace.client.killTerminal(terminalId).catch(() => undefined);
  }
  await workspace.cleanup();
}

async function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

test.describe("Workspace terminal tab rename", () => {
  test("right-click copy terminal id writes the terminal id to the clipboard", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);

    const workspace = await seedWorkspace({ repoPrefix: "workspace-terminal-copy-id-" });
    let terminalId: string | null = null;

    try {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await gotoWorkspace(page, workspace.workspaceId);
      await clickNewTerminal(page);
      terminalId = await waitForCreatedTerminalId(workspace);

      const tab = page.getByTestId(`workspace-tab-terminal_${terminalId}`).first();
      await expect(tab).toBeVisible({ timeout: 15_000 });

      await tab.click({ button: "right" });
      const copyTerminalId = page.getByRole("menuitem", {
        name: /^Copy terminal id/,
      });
      await expect(copyTerminalId).toBeVisible({ timeout: 10_000 });
      await copyTerminalId.click();

      await expect.poll(() => readClipboard(page)).toBe(terminalId);
    } finally {
      await cleanupTerminal(workspace, terminalId);
    }
  });

  test("renames and moves a compact terminal tab in a row of agents", async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);

    const workspace = await seedWorkspace({ repoPrefix: "workspace-terminal-rename-" });
    let terminalId: string | null = null;

    try {
      await page.setViewportSize({ width: 1680, height: 800 });
      for (let index = 1; index <= 5; index += 1) {
        await createMockIdleAgent(workspace.client, {
          cwd: workspace.repoPath,
          workspaceId: workspace.workspaceId,
          title: `Agent de test ${index}`,
        });
      }
      await gotoWorkspace(page, workspace.workspaceId);
      await expect(page.locator('[data-testid^="workspace-tab-agent_"]')).toHaveCount(5);
      const { terminal, error } = await workspace.client.createTerminal(
        workspace.repoPath,
        undefined,
        undefined,
        { workspaceId: workspace.workspaceId, command: "/bin/cat" },
      );
      if (!terminal) throw new Error(error ?? "Expected a terminal to be created");
      terminalId = terminal.id;
      await navigateToTerminal(page, { workspaceId: workspace.workspaceId, terminalId });

      const tab = page.getByTestId(`workspace-tab-terminal_${terminalId}`).first();
      await expect(tab).toBeVisible({ timeout: 15_000 });
      await expect(tab).toHaveCSS("width", "52px");
      await expect(tab.locator("svg")).toBeVisible();
      await expect(tab).toHaveAttribute("aria-selected", "true");

      await tab.click({ button: "right" });
      const renameItem = page.getByRole("menuitem", { name: "Rename", exact: true });
      await expect(renameItem).toBeVisible({ timeout: 10_000 });
      await renameItem.click();

      const modalPrefix = `workspace-tab-rename-modal-terminal-${terminalId}`;
      const input = renameModalInput(page, modalPrefix);
      await expect(input).toBeVisible({ timeout: 10_000 });

      const title = "Terminal de vérification des onglets compacts";
      await input.fill(title);
      await renameModalSubmit(page, modalPrefix).click();

      await expect(input).toHaveCount(0, { timeout: 15_000 });
      await expect(tab).toHaveAccessibleName(title);
      await expect(tab).toHaveText("");
      await expect.poll(() => fetchTerminalTitle(workspace, terminalId!)).toBe(title);

      const row = page.getByTestId("workspace-tabs-row").filter({ has: tab });
      const scroll = row.getByTestId("workspace-tabs-scroll");
      const firstAgent = row.locator('[data-testid^="workspace-tab-agent_"]').first();
      const isOverflowing = () => scroll.evaluate((node) => node.scrollWidth > node.clientWidth);
      const readScrollOffset = () => scroll.evaluate((node) => node.scrollLeft);
      const close = row.getByTestId(`workspace-terminal-close-${terminalId}`);
      const closeOverlay = close.locator("..");
      await expect.poll(isOverflowing).toBe(false);
      await firstAgent.click();
      await expect(tab).toHaveAttribute("aria-selected", "false");
      await tab.hover({ position: { x: 14, y: 12 } });
      await expect(closeOverlay).toHaveCSS("opacity", "1");
      await expect(page.getByTestId(`workspace-tab-tooltip-terminal_${terminalId}`)).toHaveText(
        title,
      );
      await page.screenshot({ path: testInfo.outputPath("terminaux-barre-large.png") });

      const source = await tab.boundingBox();
      const destination = await firstAgent.boundingBox();
      if (!source || !destination) throw new Error("Expected both tab chips to be visible");
      const x = source.x + 14;
      const y = source.y + source.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 12, y);
      await page.mouse.move(destination.x + 8, y, { steps: 20 });
      await page.mouse.up();
      await expect(row.locator('[data-testid^="workspace-tab-"]').first()).toHaveAttribute(
        "data-testid",
        `workspace-tab-terminal_${terminalId}`,
      );
      await expect(tab).toHaveCSS("width", "52px");
      await expect(tab).toHaveAttribute("aria-selected", "true");

      await page.setViewportSize({ width: 960, height: 800 });
      await expect.poll(isOverflowing).toBe(true);
      await expect(tab).toHaveCSS("width", "52px");
      await scroll.hover({ position: { x: 120, y: 12 } });
      await page.mouse.wheel(0, 250);
      await expect.poll(readScrollOffset).toBeGreaterThan(0);
      await scroll.evaluate((node) => {
        node.scrollLeft = 0;
      });
      await tab.hover({ position: { x: 14, y: 12 } });
      await expect(closeOverlay).toHaveCSS("opacity", "1");
      await expect(page.getByTestId(`workspace-tab-tooltip-terminal_${terminalId}`)).toHaveText(
        title,
      );
      await page.screenshot({ path: testInfo.outputPath("terminaux-barre-etroite.png") });
      const [confirmation] = await Promise.all([
        page.waitForEvent("dialog").then(async (dialog) => {
          await dialog.accept();
          return dialog.message();
        }),
        close.click(),
      ]);
      expect(confirmation).toContain("Close terminal?");
      await expect(tab).toHaveCount(0);
    } finally {
      await cleanupTerminal(workspace, terminalId);
    }
  });
});
