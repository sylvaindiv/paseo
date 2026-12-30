import { test, expect, type Page } from "../support/fixtures";
import { gotoWorkspace } from "../support/helpers/launcher";
import { renameModalInput, renameModalSubmit } from "../support/helpers/rename";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { selectWorkspaceInSidebar } from "../support/helpers/sidebar";
import { navigateToTerminal } from "../support/helpers/terminal-perf";

function terminalTab(page: Page, terminalId: string) {
  // The terminal keeps the same identity while its accessible name loads.
  return page.getByTestId(`workspace-tab-terminal_${terminalId}`).filter({ visible: true }).first();
}

async function createNamedTerminal(page: Page, workspace: SeededWorkspace, title: string) {
  // Use a terminal without shell startup scripts that can submit a title during the test.
  const { terminal, error } = await workspace.client.createTerminal(
    workspace.repoPath,
    undefined,
    undefined,
    {
      workspaceId: workspace.workspaceId,
      command: "/bin/cat",
    },
  );
  if (!terminal) throw new Error(error ?? "Expected a terminal to be created");
  const terminalId = terminal.id;
  await navigateToTerminal(page, { workspaceId: workspace.workspaceId, terminalId });
  await terminalTab(page, terminalId).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const modal = `workspace-tab-rename-modal-terminal-${terminalId}`;
  await renameModalInput(page, modal).fill(title);
  await renameModalSubmit(page, modal).click();
  await expect(renameModalInput(page, modal)).toHaveCount(0);
  await expect(terminalTab(page, terminalId)).toHaveAccessibleName(title);
  return terminalId;
}

async function recordRestoredTabNames(page: Page, terminalId: string) {
  // Install before the next document loads: a final-state assertion would miss the flash.
  await page.addInitScript((id) => {
    const samples: string[] = [];
    Object.assign(window, { terminalTitleSamples: samples });
    new MutationObserver(() => {
      const tab = document.querySelector(`[data-testid="workspace-tab-terminal_${id}"]`);
      if (!tab) return;
      const name = tab.getAttribute("aria-label") ?? "";
      if (samples.at(-1) !== name) samples.push(name);
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-label"],
    });
  }, terminalId);
}

async function expectRestoredTitle(page: Page, terminalId: string, title: string, stage: string) {
  const tab = terminalTab(page, terminalId);
  await expect(tab).toHaveAccessibleName(title, { timeout: 30_000 });
  await expect(tab).toHaveText("");
  await expect(tab.locator("svg")).toBeVisible();
  await tab.hover({ position: { x: 14, y: 12 } });
  await expect(page.getByTestId(`workspace-tab-tooltip-terminal_${terminalId}`)).toHaveText(title);
  const samples = await page.evaluate(
    () => (window as unknown as { terminalTitleSamples: string[] }).terminalTitleSamples,
  );
  await test.info().attach(`${stage}-tab-names`, {
    body: JSON.stringify(samples),
    contentType: "application/json",
  });
  expect(samples).toContain(title);
  expect(samples).not.toContain("Terminal");
}

test("restored terminal titles do not flash a default name while loading", async ({ page }) => {
  const workspace = await seedWorkspace({ repoPrefix: "terminal-title-loading-", git: false });
  const other = await seedWorkspace({ repoPrefix: "terminal-title-other-", git: false });
  try {
    const title = "My named terminal";
    const terminalId = await createNamedTerminal(page, workspace, title);
    await recordRestoredTabNames(page, terminalId);

    await test.step("reload with a terminal tab restored", async () => {
      await page.reload();
      await expectRestoredTitle(page, terminalId, title, "reload");
    });

    await test.step("first workspace visit in a fresh page session", async () => {
      await gotoWorkspace(page, other.workspaceId);
      await selectWorkspaceInSidebar(page, workspace.workspaceId);
      await expectRestoredTitle(page, terminalId, title, "first-visit");
    });

    await test.step("return to the workspace with its titles already loaded", async () => {
      await selectWorkspaceInSidebar(page, other.workspaceId);
      await selectWorkspaceInSidebar(page, workspace.workspaceId);
      await expectRestoredTitle(page, terminalId, title, "return-visit");
    });
  } finally {
    await workspace.cleanup();
    await other.cleanup();
  }
});
