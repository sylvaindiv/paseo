import type { Locator } from "@playwright/test";
import {
  interactiveExamples,
  interactiveFieldsAndChartExample,
  longChartLabel,
  originalDescription,
  scheduledPosts,
  scheduledPostsExample,
  thingsLocalChoices,
  thingsLocalInteractiveExample,
  updatedDescription,
} from "../support/helpers/interactive-examples";
import { scrollTimelineToOldestLoadedEdge } from "../support/helpers/timeline-pagination";
import { gateNextAgentMessage } from "../support/helpers/agent-message-gate";
import { extractInteractiveDocumentId } from "@getpaseo/protocol/interactive-response-reference";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { expect, test as base } from "../support/fixtures";
import { seedMockAgentWorkspace, openAgentRoute } from "../support/helpers/mock-agent";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import { daemonWsRoutePattern } from "../support/helpers/daemon-port";

const test = base.extend({
  e2eInjectPaseoTools: [true, { scope: "worker" }],
});
const input = {
  title: "Choose your plan",
  summary: "Compare the plans and send your choice.",
  source:
    'root = Layout([Text("A plan for this project"), Comparison(["Plan", "Price"], [["Basic", "10"], ["Pro", "20"]]), Selection("plan", "Your plan", ["Basic", "Pro"]), Input("notes", "Notes"), BarChart([{label:"Basic",value:10},{label:"Pro",value:20}], "Monthly price")])',
};
test.describe("interactive catalog references", () => {
  test.use({ hasTouch: true });

  for (const theme of ["light", "dark"] as const) {
    test(`Cavaillon comparison, form and chart in ${theme} mode`, async ({ page }, info) => {
      const session = await seedMockAgentWorkspace({
        repoPrefix: "interactive-cavaillon-",
        title: "Fiche Cavaillon",
        initialPrompt: `Render synthetic interactive response: ${JSON.stringify(interactiveExamples)}`,
      });
      try {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width: 1450, height: 1000 });
        await openAgentRoute(page, session);
        const rail = page.getByTestId("interactive-response-rail");
        const card = rail.getByTestId("interactive-response").filter({ visible: true });
        const chat = page.getByTestId("agent-chat-scroll");
        const [compare, form, chart] = interactiveExamples.map(({ title }) =>
          rail.getByRole("button", { name: title, exact: true }),
        ) as [Locator, Locator, Locator];
        const before = card.getByText(originalDescription, { exact: true });
        const after = card.getByText(updatedDescription, { exact: true });
        const formOption = card.getByRole("button", { name: "À revoir", exact: true });
        const note = card.getByRole("textbox", { name: "Note" });
        const point = card.getByRole("button", { name: `${longChartLabel}: 56`, exact: true });
        const send = card.getByRole("button", { name: "Send to agent", exact: true });

        for (const layout of ["desktop", "sidebar", "390px"] as const) {
          if (layout === "sidebar") {
            await page.getByTestId("workspace-todos-toggle").filter({ visible: true }).click();
            await expect(
              page.getByTestId("workspace-todos-panel").filter({ visible: true }),
            ).toBeVisible();
          }
          if (layout === "390px") {
            await page.getByTestId("workspace-todos-close").click();
            await page.setViewportSize({ width: 390, height: 844 });
          }

          await compare.click();
          await expect(card.getByText("Unchanged", { exact: true })).toBeVisible();
          await expect(
            card.getByText("730 Rte d’Avignon, 84300 Cavaillon", { exact: true }),
          ).toBeVisible();
          await expect
            .poll(async () => {
              const [left, right, field] = await Promise.all([
                before.boundingBox(),
                after.boundingBox(),
                card.getByText("Description", { exact: true }).boundingBox(),
              ]);
              if (!left || !right || !field) return false;
              return layout === "390px"
                ? right.y > left.y && left.y - field.y < 90 && left.width > 240 && right.width > 240
                : Math.abs(left.y - right.y) < 1 && left.width > 220 && right.width > 220;
            })
            .toBe(true);
          const widths = await Promise.all(
            [before, after].map(async (cell) => (await cell.boundingBox())!.width),
          );
          info.annotations.push({
            type: `Description cells (${layout})`,
            description: widths.map(Math.round).join(" / "),
          });
          for (const cell of [before, after]) {
            await expect(cell).toHaveCSS("user-select", "text");
            expect(
              await cell.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
            ).toBe(true);
          }
          await rail.screenshot({ path: info.outputPath(`comparison-${theme}-${layout}.png`) });

          await form.click();
          if (layout === "desktop") {
            await formOption.press("Enter");
            await note.fill("Vérifier l’adresse");
          } else if (layout === "390px") {
            await card.getByRole("button", { name: "Valider", exact: true }).tap();
            await expect(formOption).toHaveAttribute("aria-pressed", "false");
            await formOption.tap();
          }
          await expect(formOption).toHaveAttribute("aria-pressed", "true");
          await expect(note).toHaveValue("Vérifier l’adresse");
          await rail.screenshot({ path: info.outputPath(`form-${theme}-${layout}.png`) });

          await chart.click();
          if (layout === "390px") await point.tap();
          else await point.press("Enter");
          await expect(point).toHaveAttribute("aria-pressed", "true");
          await expect(point.getByText(longChartLabel)).toBeInViewport();
          await expect(point.getByText("56", { exact: true })).toBeInViewport();
          await expectRailSize(rail, chat, layout === "390px");
          await rail.screenshot({ path: info.outputPath(`chart-${theme}-${layout}.png`) });
        }

        await form.click();
        await expect(note).toHaveValue("Vérifier l’adresse");
        await expect(send).toBeEnabled();
        await page.reload();
        await form.click();
        await expect(formOption).toHaveAttribute("aria-pressed", "true");
        await expect(note).toHaveValue("Vérifier l’adresse");
        await expect(page.getByText("Selection received:", { exact: false })).toHaveCount(0);
        await send.tap();
        await expect(card.getByRole("button", { name: "Sent", exact: true })).toBeVisible();
        await expect(
          page.getByText(
            'Selection received: {"decision":"À revoir","note":"Vérifier l’adresse"}',
            { exact: true },
          ),
        ).toBeVisible();
      } finally {
        await session.cleanup();
      }
    });
  }
});

test("interactive responses persist selections and send snapshots before deepening a historical answer", async ({
  page,
}, info) => {
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-",
    title: "Interactive responses",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify(input)}`,
    featureValues: { mockAssistantResponse: "The chosen plan is recorded." },
  });
  const client = await connectDaemonClient<DaemonClient>({ clientIdPrefix: "interactive-check" });
  try {
    await client.waitForFinish(session.agentId, 15000);
    const generated = await client.fetchAgentTimeline(session.agentId, { limit: 200 });
    await info.attach("generated-timeline", {
      body: JSON.stringify(generated, null, 2),
      contentType: "application/json",
    });
    expect(JSON.stringify(generated)).toContain("documentId");
    await page.setViewportSize({ width: 1200, height: 1400 });
    const gate = await gateNextAgentMessage(page);
    await openAgentRoute(page, session);
    const card = page.getByTestId("interactive-response");
    await expect(card).toContainText(input.title);
    const tool = generated.entries.find((entry) => entry.item.type === "tool_call");
    const documentId =
      tool?.item.type === "tool_call" && tool.item.detail.type === "unknown"
        ? extractInteractiveDocumentId(tool.item.detail.output)
        : null;
    expect(documentId).not.toBeNull();
    await client.updateInteractiveResponse(session.agentId, documentId!, 0, { plan: "Basic" });
    await card.getByRole("button", { name: "Pro", exact: true }).click();
    await expect(card.getByRole("alert")).toContainText("revision conflict");
    await scrollTimelineToOldestLoadedEdge(page);
    await card.screenshot({ path: info.outputPath("interactive-conflict.png") });
    await card.getByRole("button", { name: "Reload", exact: true }).click();
    await card.getByRole("button", { name: "Pro", exact: true }).click();
    await card.getByRole("textbox", { name: "Notes" }).fill("For the team");
    await expect(card.getByText("Monthly price", { exact: true })).toBeVisible();
    await card.getByRole("button", { name: "Send to agent", exact: true }).click();
    await gate.waitForRequest();
    await expect(card.getByRole("button", { name: "Sent", exact: true })).toHaveCount(0);
    gate.accept();
    await expect(card.getByRole("button", { name: "Sent", exact: true })).toBeVisible();
    await scrollTimelineToOldestLoadedEdge(page);
    await card.screenshot({
      path: info.outputPath("interactive-desktop.png"),
      animations: "disabled",
    });
    await page.reload();
    await expect(card).toContainText(input.title);
    await expect(card.getByRole("textbox", { name: "Notes" })).toHaveValue("For the team");
    await page.getByRole("button", { name: "Explore further", exact: true }).first().click();
    await gate.waitForRequest(2);
    gate.accept(1);
    await expect(page.getByText("Explore this response:", { exact: false }).first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await scrollTimelineToOldestLoadedEdge(page);
    await expect(card).toBeVisible();
    await page.setViewportSize({ width: 390, height: 1400 });
    await scrollTimelineToOldestLoadedEdge(page);
    await card.screenshot({ path: info.outputPath("interactive-mobile-web.png") });
    const timeline = await client.fetchAgentTimeline(session.agentId, { limit: 200 });
    expect(JSON.stringify(timeline)).toContain("Selection received:");
    expect(JSON.stringify(timeline)).toContain("For the team");
    expect(timeline.agent?.model).toBe("e2e-fast-stream");
    await page.evaluate(() => {
      const settings = JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "{}");
      localStorage.setItem(
        "@paseo:app-settings",
        JSON.stringify({ ...settings, theme: "pureBlack" }),
      );
    });
    await page.setViewportSize({ width: 1200, height: 1400 });
    await page.reload();
    await scrollTimelineToOldestLoadedEdge(page);
    await expect(card).toBeVisible();
    await card.screenshot({ path: info.outputPath("interactive-dark.png") });
  } catch (error) {
    await page.screenshot({ path: info.outputPath("interactive-failure.png") });
    throw error;
  } finally {
    await client.close();
    await session.cleanup();
  }
});

test("initial styles persist while a variant replaces its own styles and pressed state", async ({
  page,
}) => {
  const html = `<style>.choices{display:flex}button{border-radius:4px}button[aria-pressed=true]{font-weight:700}</style>
    <script>
    let selected=paseo.getState()??false;
    function draw(){
      const variant=selected?'<style>button{border-radius:12px}</style>':'';
      paseo.render(variant+'<div class="choices"><button id="toggle" aria-pressed="'+selected+'">Variant</button></div>');
    }
    draw();
    paseo.on('toggle','click',()=>{selected=!selected;paseo.setState(selected);draw()});
    </script>`;
  const source = `root = HtmlArtifact(${JSON.stringify(html)})`;
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-variant-",
    title: "Preview variants",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify({ title: "Preview variants", summary: "Compare layouts", source })}`,
  });
  try {
    await openAgentRoute(page, session);
    const visual = page.getByTitle("HTML visual", { exact: true }).contentFrame();
    const button = visual.getByRole("button", { name: "Variant" });
    await expect(visual.locator(".choices")).toHaveCSS("display", "flex");
    await expect(button).toHaveCSS("border-radius", "4px");
    await button.click();
    await expect(visual.getByRole("button", { pressed: true })).toHaveCSS("font-weight", "700");
    await expect(button).toHaveCSS("border-radius", "12px");
    await button.click();
    await expect(visual.getByRole("button", { pressed: false })).toHaveCSS("border-radius", "4px");
  } finally {
    await session.cleanup();
  }
});

test("HTML visuals size the rail to their content and grow only when needed", async ({
  page,
}, info) => {
  const layouts = [
    { title: "Compact preview", width: 570, height: "0" },
    { title: "Wide preview", width: 2400, height: "900px" },
    { title: "Viewport preview", width: 570, height: "100vh" },
  ].map(({ title, width, height }) => ({
    title,
    summary: "Preview the layout before choosing.",
    source: `root = HtmlArtifact(${JSON.stringify(
      `<section style="max-width:${width}px;margin:auto"><div style="width:${width}px;min-height:${height};padding:20px"><h2>${title}</h2><label><input id="include" type="checkbox">Include details</label><p><button id="choose" style="border-radius:11px">Choose</button></p></div></section>`,
    )})`,
  }));
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-html-width-",
    title: "Preview widths",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify(layouts)}`,
  });
  try {
    await page.setViewportSize({ width: 2560, height: 1100 });
    await openAgentRoute(page, session);
    const rail = page.getByTestId("interactive-response-rail");
    const chat = page.getByTestId("agent-chat-scroll");
    const card = rail.getByTestId("interactive-response").filter({ visible: true });
    const frame = card.getByTitle("HTML visual", { exact: true });
    const compact = rail.getByRole("button", { name: "Compact preview", exact: true });
    const wide = rail.getByRole("button", { name: "Wide preview", exact: true });
    await expect(
      frame.contentFrame().getByRole("heading", { name: "Compact preview" }),
    ).toBeVisible();
    await expect.poll(async () => (await rail.boundingBox())?.width).toBeCloseTo(620, 0);
    await expect.poll(async () => (await frame.boundingBox())?.height).toBeLessThan(250);
    await expectRailSize(rail, chat, false);
    const visual = frame.contentFrame();
    await expect(visual.getByRole("checkbox")).toHaveCSS("width", "16px");
    await expect(visual.getByRole("button", { name: "Choose" })).toHaveCSS("border-radius", "11px");
    await expect(card.getByRole("button", { name: "Reload" })).toHaveCount(0);
    await rail.screenshot({ path: info.outputPath("html-preview-compact.png") });
    await wide.click();
    await expect(frame.contentFrame().getByRole("heading", { name: "Wide preview" })).toBeVisible();
    await expectRailSize(rail, chat);
    await expect.poll(async () => (await frame.boundingBox())?.height).toBeGreaterThanOrEqual(900);
    await expectNoVerticalScroll(rail);
    await rail.screenshot({ path: info.outputPath("html-preview-wide.png") });
    await rail.getByRole("button", { name: "Viewport preview", exact: true }).click();
    await expect(
      frame.contentFrame().getByRole("heading", { name: "Viewport preview" }),
    ).toBeVisible();
    await expect.poll(async () => (await frame.boundingBox())?.height).toBeLessThan(430);
    await compact.click();
    await expect.poll(async () => (await rail.boundingBox())?.width).toBeCloseTo(620, 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectRailSize(rail, chat);
    // Crossing the compact breakpoint can replace the rail during the scroll.
    await expect(async () => {
      await rail.scrollIntoViewIfNeeded({ timeout: 1_500 });
      await expect(frame.contentFrame().getByRole("button", { name: "Choose" })).toBeInViewport({
        timeout: 1_500,
      });
    }).toPass({ timeout: 10_000 });
    await rail.screenshot({ path: info.outputPath("html-preview-mobile.png") });
  } finally {
    await session.cleanup();
  }
});

for (const width of [1450, 390]) {
  test(`responsive proposal dimensions settle after switching at ${width}px`, async ({
    page,
  }, info) => {
    const responsive = `<style>
      .preview { width:320px; min-height:180px }
      @media (max-width:620px) { .preview { width:720px; min-height:280px } }
    </style>
    <script>
      let picked=paseo.getState()??false;
      function draw(){paseo.render('<div class="preview"><aside>Preview sidebar</aside><button id="pick">'+(picked?'Picked':'Pick')+'</button></div>')}
      draw();
      paseo.on('pick','click',()=>{picked=true;paseo.setState(picked);paseo.propose('Responsive chosen');draw()});
    </script>`;
    const proposals = [
      { title: "A · Compact", html: '<div style="width:430px">Compact preview</div>' },
      { title: "B · Responsive", html: responsive },
      { title: "C · Wide", html: '<div style="width:760px">Wide preview</div>' },
    ].map(({ title, html }) => ({
      title,
      summary: "Preview the layout before choosing.",
      source: `root = HtmlArtifact(${JSON.stringify(html)})`,
    }));
    const session = await seedMockAgentWorkspace({
      repoPrefix: "interactive-responsive-",
      title: "Responsive previews",
      initialPrompt: `Render synthetic interactive response: ${JSON.stringify(proposals)}`,
    });
    try {
      await page.setViewportSize({ width, height: 900 });
      await openAgentRoute(page, session);
      const rail = page.getByTestId("interactive-response-rail");
      const frame = rail
        .getByTestId("interactive-response")
        .filter({ visible: true })
        .getByTitle("HTML visual", { exact: true });
      const visual = frame.contentFrame();
      const select = (title: string) =>
        rail.getByRole("button", { name: title, exact: true }).click();
      const expectStableDimensions = async () => {
        const samples = await frame.evaluate(async (element) => {
          const sizes = [];
          for (let index = 0; index < 36; index++) {
            await new Promise(requestAnimationFrame);
            if (index < 12) continue;
            const bounds = element.getBoundingClientRect();
            sizes.push([bounds.width, bounds.height]);
          }
          return sizes;
        });
        expect(samples).toEqual(Array.from({ length: 24 }, () => samples[0]));
      };

      await expect(visual.getByText("Compact preview")).toBeVisible();
      await select("B · Responsive");
      await expect(visual.getByRole("button", { name: "Pick", exact: true })).toBeVisible();
      await expect(visual.locator("aside").getByText("Preview sidebar")).toBeVisible();
      await expectStableDimensions();
      await visual.getByRole("button", { name: "Pick", exact: true }).click();
      await expect(visual.getByRole("button", { name: "Picked", exact: true })).toBeVisible();
      await select("C · Wide");
      await expect(visual.getByText("Wide preview")).toBeVisible();
      await select("B · Responsive");
      await expect(visual.getByRole("button", { name: "Picked", exact: true })).toBeVisible();
      await expectStableDimensions();
      await rail.getByRole("button", { name: "Send to agent", exact: true }).click();
      await expect(rail.getByRole("button", { name: "Sent", exact: true })).toBeVisible();
      await expect(page.getByText(/Selection received:.*Responsive chosen/)).toBeVisible();
      await rail.screenshot({ path: info.outputPath(`responsive-proposal-${width}.png`) });
    } finally {
      await session.cleanup();
    }
  });
}

test("custom JavaScript restores state, filters dynamic markup and sends only after confirmation", async ({
  page,
}, info) => {
  const script = `let count=paseo.getState()?.count??2;
function draw(){paseo.render('<style>button{padding:12px;border-radius:8px}</style><h2>Project calculator</h2><button id="add">Add: '+count+'</button><input id="amount" type="range" min="0" max="10" value="'+count+'"><textarea id="note" aria-label="Note"></textarea><img src="https://example.com/paseo-artifact-exfil"><div onclick="parent.postMessage(1)" id="dynamic">Offline</div>')}
function save(){paseo.setState({count});paseo.propose('Choose '+count);draw()}
draw();paseo.on('add','click',()=>{count++;save()});paseo.on('amount','input',event=>{count=Number(event.value);save()});paseo.on('note','input',event=>paseo.propose(event.value));
if([typeof fetch,typeof parent,typeof document,typeof WebSocket,typeof process].some(value=>value!=='undefined')) throw Error('Host access');`;
  const html = "<script>" + script + "</script>";
  const source = `root = Layout([HtmlArtifact(${JSON.stringify(html)})])`;
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-script-",
    title: "Custom visual",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify({ title: "Project calculator", summary: "Adjust and confirm", source })}`,
    featureValues: { mockAssistantResponse: "Choice received." },
  });
  const client = await connectDaemonClient<DaemonClient>({ clientIdPrefix: "interactive-script" });
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("paseo-artifact-exfil")) requests.push(request.url());
  });
  try {
    await page.setViewportSize({ width: 2560, height: 1100 });
    await openAgentRoute(page, session);
    const card = page.getByTestId("interactive-response");
    const frame = page.getByTitle("HTML visual", { exact: true });
    const visual = frame.contentFrame();
    await visual.getByRole("button", { name: "Add: 2", exact: true }).click();
    await expect(visual.getByRole("button", { name: "Add: 3", exact: true })).toBeVisible();
    await expect(card.getByText("Choose 3", { exact: true })).toBeVisible();
    await visual.getByRole("textbox", { name: "Note" }).fill("A multiline note");
    await expect(card.getByText("A multiline note", { exact: true })).toBeVisible();
    await visual.getByRole("slider").focus();
    await visual.getByRole("slider").press("ArrowRight");
    await expect(visual.getByRole("button", { name: "Add: 4", exact: true })).toBeVisible();
    await expect(visual.getByRole("slider")).toBeFocused();
    await visual.getByRole("slider").press("ArrowLeft");
    await expect(visual.getByRole("button", { name: "Add: 3", exact: true })).toBeVisible();
    const slider = visual.getByRole("slider");
    const bounds = await slider.boundingBox();
    if (!bounds) throw new Error("Missing slider bounds");
    const y = bounds.y + bounds.height / 2;
    await page.mouse.move(bounds.x + 8 + (bounds.width - 16) * 0.3, y);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 8 + (bounds.width - 16) * 0.5, y);
    await expect(visual.getByRole("button", { name: "Add: 5", exact: true })).toBeVisible();
    await page.mouse.move(bounds.x + 8 + (bounds.width - 16) * 0.9, y);
    await page.mouse.up();
    await expect(visual.getByRole("button", { name: "Add: 9", exact: true })).toBeVisible();
    await slider.press("Home");
    await expect(visual.getByRole("button", { name: "Add: 0", exact: true })).toBeVisible();
    for (const value of [1, 2, 3]) {
      await slider.press("ArrowRight");
      await expect(
        visual.getByRole("button", { name: `Add: ${value}`, exact: true }),
      ).toBeVisible();
    }
    await expect(page.getByText("Selection received:", { exact: false })).toHaveCount(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.locator('iframe[title="HTML visual"]')).toHaveCount(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(visual.getByRole("button", { name: "Add: 3", exact: true })).toBeVisible();
    await page.reload();
    await expect(visual.getByRole("button", { name: "Add: 3", exact: true })).toBeVisible();
    await expect(card.getByText("Choose 3", { exact: true })).toBeVisible();
    await page.evaluate(() => window.postMessage({ type: "state", value: "forged" }, "*"));
    await expect(card).not.toContainText("forged");

    const todos = page.getByTestId("workspace-todos-panel").filter({ visible: true });
    await page.getByTestId("workspace-todos-toggle").filter({ visible: true }).click();
    await expect(todos).toBeVisible();
    const message = page.getByTestId("assistant-message").first();
    await expect(message).toBeVisible();
    const chat = page.getByTestId("agent-chat-scroll");
    const rail = page.getByTestId("interactive-response-rail");
    await expectRailSize(rail, chat, false);
    await expect(rail.getByRole("button", { name: "Project calculator", exact: true })).toHaveCount(
      0,
    );
    await rail.scrollIntoViewIfNeeded();
    await rail.screenshot({ path: info.outputPath("interactive-single-desktop.png") });

    await visual.getByRole("button", { name: "Add: 3", exact: true }).click();
    await expect(visual.getByRole("button", { name: "Add: 4", exact: true })).toBeVisible();
    await expect(card.getByText("Choose 4", { exact: true })).toBeVisible();
    await expect(page.getByText("Selection received:", { exact: false })).toHaveCount(0);
    await page.getByTestId("workspace-todos-close").click();
    await expectRailSize(rail, chat, false);

    await page.setViewportSize({ width: 390, height: 844 });
    await expectRailSize(rail, chat);
    await rail.scrollIntoViewIfNeeded();
    await rail.screenshot({ path: info.outputPath("interactive-single-compact.png") });
    await expect(card.getByText("Choose 4", { exact: true })).toBeVisible();

    await card.getByRole("button", { name: "Send to agent", exact: true }).click();
    await expect(card.getByRole("button", { name: "Sent", exact: true })).toBeVisible();
    const timeline = await client.fetchAgentTimeline(session.agentId, { limit: 200 });
    expect(JSON.stringify(timeline)).toContain("Choose 4");
    expect(requests).toEqual([]);
  } finally {
    await client.close();
    await session.cleanup();
  }
});

for (const width of [1450, 390]) {
  test(`short questions fit their content before and after sending at ${width}px`, async ({
    page,
  }, info) => {
    const question = {
      title: "Choose a delivery option",
      summary: "Which delivery option should we use?",
      source:
        'root = Selection("delivery", "Your choice", ["Keep the current schedule", "Move delivery to next week"])',
    };
    const session = await seedMockAgentWorkspace({
      repoPrefix: "interactive-question-",
      title: question.title,
      initialPrompt: `Render synthetic interactive response: ${JSON.stringify(question)}`,
    });
    try {
      await page.setViewportSize({ width, height: 844 });
      await openAgentRoute(page, session);
      const chat = page.getByTestId("agent-chat-scroll");
      const rail = page.getByTestId("interactive-response-rail");
      const first = rail.getByRole("button", { name: "Keep the current schedule" });
      const second = rail.getByRole("button", { name: "Move delivery to next week" });
      const send = rail.getByRole("button", { name: "Send to agent" });
      await first.click();
      for (const [state, action] of [
        ["ready", send],
        ["sent", rail.getByRole("button", { name: "Sent", exact: true })],
      ] as const) {
        await expect(action).toBeVisible();
        const [panel, viewport, option1, option2, button] = await Promise.all([
          rail.boundingBox(),
          conversationViewport(chat),
          first.boundingBox(),
          second.boundingBox(),
          action.boundingBox(),
        ]);
        expect(panel!.x).toBeGreaterThanOrEqual(viewport!.x - 1);
        expect(panel!.x + panel!.width).toBeLessThanOrEqual(viewport!.x + viewport!.width + 1);
        expect(Math.abs(centerX(panel!) - centerX(viewport!))).toBeLessThanOrEqual(2);
        expect(panel!.y + panel!.height - button!.y - button!.height).toBeCloseTo(17, 0);
        if (width > 390) {
          expect(option1!.y).toBeCloseTo(option2!.y, 0);
          expect(panel!.x + panel!.width - option2!.x - option2!.width).toBeCloseTo(17, 0);
        } else {
          expect(option2!.y).toBeGreaterThan(option1!.y);
          expect(option2!.x + option2!.width).toBeLessThan(panel!.x + panel!.width);
        }
        await scrollTimelineToOldestLoadedEdge(page);
        await rail.screenshot({ path: info.outputPath(`question-${width}-${state}.png`) });
        if (state === "ready") await send.click();
      }
    } finally {
      await session.cleanup();
    }
  });
}

function centerX(box: { x: number; width: number }) {
  return box.x + box.width / 2;
}

function conversationViewport(chat: Locator) {
  return chat.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return {
      x: bounds.x + element.clientLeft,
      width: element.clientWidth,
      height: element.clientHeight,
    };
  });
}

async function expectRailSize(
  rail: Locator,
  chat: Locator,
  fullWidth: boolean | "adaptive" = true,
) {
  await expect
    .poll(async () => {
      const [panel, viewport] = await Promise.all([rail.boundingBox(), conversationViewport(chat)]);
      if (!panel) return false;
      const availableWidth = viewport.width - 24;
      const fillsWidth = Math.abs(panel.width - availableWidth) <= 2;
      return (
        Math.abs(centerX(panel) - centerX(viewport)) <= 2 &&
        panel.width <= availableWidth + 2 &&
        (fullWidth === "adaptive" || fillsWidth === fullWidth)
      );
    })
    .toBe(true);
}

async function expectNoVerticalScroll(rail: Locator) {
  const content = rail.getByTestId("interactive-response-content").filter({ visible: true });
  await expect
    .poll(() =>
      content.evaluate(
        (el) =>
          el.scrollHeight <= el.clientHeight + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          !["auto", "scroll"].includes(getComputedStyle(el).overflowY),
      ),
    )
    .toBe(true);
}

test("Things Local multiple choices fit the chat, persist and send only on confirmation", async ({
  page,
}, info) => {
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-things-local-",
    title: thingsLocalInteractiveExample.title,
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify([
      thingsLocalInteractiveExample,
      {
        title: "Question courte",
        summary: "Choisir un jour.",
        source: 'root = Layout([Selection("day","Jour",["Lundi","Mardi"])])',
      },
    ])}`,
  });
  const client = await connectDaemonClient<DaemonClient>({
    clientIdPrefix: "interactive-things-local",
  });
  const oldClient = await connectDaemonClient<DaemonClient>({
    clientIdPrefix: "interactive-previous-app",
    capabilities: { interactive_multi_selection: false },
  });
  try {
    await client.waitForFinish(session.agentId, 15000);
    const timeline = await client.fetchAgentTimeline(session.agentId, { limit: 50 });
    const documentIds = timeline.entries.flatMap(({ item }) => {
      if (item.type !== "tool_call" || item.detail.type !== "unknown") return [];
      const id = extractInteractiveDocumentId(item.detail.output);
      return id ? [id] : [];
    });
    expect(documentIds).toHaveLength(2);
    for (const id of documentIds) {
      const current = await client.getInteractiveResponse(session.agentId, id);
      const old = await oldClient.getInteractiveResponse(session.agentId, id);
      expect(current.document).not.toBeNull();
      if (current.document!.title === thingsLocalInteractiveExample.title) {
        expect(old.document).toBeNull();
        expect(old.error).toContain("Update Paseo");
      } else {
        expect(old.document).toEqual(current.document);
      }
    }

    await page.setViewportSize({ width: 1450, height: 900 });
    await openAgentRoute(page, session);
    const chat = page.getByTestId("agent-chat-scroll");
    const rail = page.getByTestId("interactive-response-rail");
    const panel = rail.getByTestId("interactive-response").filter({ visible: true });
    const formTab = rail.getByRole("button", {
      name: thingsLocalInteractiveExample.title,
      exact: true,
    });
    const shortTab = rail.getByRole("button", { name: "Question courte", exact: true });
    const today = panel.getByRole("checkbox", { name: "Aujourd’hui", exact: true });
    const week = panel.getByRole("checkbox", { name: "Cette semaine", exact: true });
    const send = panel.getByRole("button", { name: "Send to agent", exact: true });

    await expect(send).toBeEnabled();
    await today.focus();
    await expect(today).toBeFocused();
    await today.press("Space");
    await panel.getByText(thingsLocalChoices[1]!.description, { exact: true }).click();
    await expect(today).toHaveAttribute("aria-checked", "true");
    await expect(week).toHaveAttribute("aria-checked", "true");
    await week.press("Space");
    await expect(week).toHaveAttribute("aria-checked", "false");
    await shortTab.click();
    await formTab.click();
    await expect(today).toHaveAttribute("aria-checked", "true");

    await page.getByTestId("workspace-todos-toggle").filter({ visible: true }).click();
    await expect(page.getByTestId("workspace-todos-panel").filter({ visible: true })).toBeVisible();
    await expectRailSize(rail, chat, "adaptive");
    await page.getByTestId("workspace-todos-close").click();
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const width of [1450, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expectRailSize(rail, chat, width === 390);
        await expectNoVerticalScroll(rail);
        await expect
          .poll(async () => {
            const [a, b] = await Promise.all([today.boundingBox(), week.boundingBox()]);
            if (!a || !b) return false;
            return width === 390
              ? Math.abs(a.x - b.x) <= 1 && b.y > a.y
              : Math.abs(a.y - b.y) <= 1 && b.x > a.x;
          })
          .toBe(true);
        const description = panel.getByText(thingsLocalChoices[0]!.description, { exact: true });
        expect(await description.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        if (width === 390) await send.scrollIntoViewIfNeeded();
        else await rail.scrollIntoViewIfNeeded();
        await expect(panel.getByRole("checkbox", { name: "🧠 Projets" })).toBeInViewport();
        await expect(send).toBeInViewport();
        await rail.screenshot({ path: info.outputPath(`things-local-${theme}-${width}.png`) });
      }
    }

    await page.reload();
    await formTab.click();
    await expect(today).toHaveAttribute("aria-checked", "true");
    await expect(week).toHaveAttribute("aria-checked", "false");
    await expect(page.getByText("Selection received:", { exact: false })).toHaveCount(0);
    await send.click();
    await expect(panel.getByRole("button", { name: "Sent", exact: true })).toBeDisabled();
    const sent = await client.fetchAgentTimeline(session.agentId, { limit: 50 });
    const messages = sent.entries.filter(
      ({ item }) =>
        item.type === "user_message" && JSON.stringify(item).includes("À ajouter sur iPhone:"),
    );
    expect(messages).toHaveLength(1);
    expect(JSON.stringify(messages[0])).toContain("Aujourd’hui");
    expect(JSON.stringify(messages[0])).not.toContain("Cette semaine");
  } finally {
    await oldClient.close();
    await client.close();
    await session.cleanup();
  }
});

test("long post comparisons stay centered and group each pair by its scheduled time", async ({
  page,
}, info) => {
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-post-comparison-",
    title: scheduledPostsExample.title,
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify(scheduledPostsExample)}`,
  });
  try {
    await page.setViewportSize({ width: 2048, height: 980 });
    await openAgentRoute(page, session);
    const rail = page.getByTestId("interactive-response-rail");
    const chat = page.getByTestId("agent-chat-scroll");
    const entries = rail.getByTestId("interactive-comparison-entry");
    await expect(entries).toHaveCount(2);
    const first = entries.first();
    const old = first.getByText("Déjà programmé", { exact: true });
    const proposed = first.getByText("Proposé", { exact: true });
    const link = first.getByText(scheduledPosts[0]![2]!.split("\n")[1]!, { exact: true });
    for (const width of [2048, 390]) {
      await page.setViewportSize({ width, height: 980 });
      await expectRailSize(rail, chat, width === 390);
      await expectNoVerticalScroll(rail);
      expect((await rail.boundingBox())!.width).toBeLessThan(800);
      await expect
        .poll(async () => {
          const [left, right] = await Promise.all([old.boundingBox(), proposed.boundingBox()]);
          return width === 390 ? right!.y > left!.y : Math.abs(left!.y - right!.y) < 1;
        })
        .toBe(true);
      await expect(first.getByText(scheduledPosts[0]![0]!, { exact: true })).toBeVisible();
      expect(await link.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
        true,
      );
      await rail.screenshot({ path: info.outputPath(`scheduled-posts-${width}.png`) });
    }
  } finally {
    await session.cleanup();
  }
});

test("fields and chart points use available width without a nested scroll area", async ({
  page,
}, info) => {
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-responsive-fields-",
    title: interactiveFieldsAndChartExample.title,
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify(interactiveFieldsAndChartExample)}`,
  });
  try {
    await page.setViewportSize({ width: 1450, height: 900 });
    await openAgentRoute(page, session);
    const rail = page.getByTestId("interactive-response-rail");
    const pairs = [
      [rail.getByRole("textbox", { name: "Lundi" }), rail.getByRole("textbox", { name: "Mardi" })],
      [
        rail.getByRole("button", { name: "Lundi: 12" }),
        rail.getByRole("button", { name: "Mardi: 18" }),
      ],
    ];
    await rail.getByRole("textbox", { name: "Lundi" }).fill("Confirmer");
    for (const width of [1450, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoVerticalScroll(rail);
      for (const [first, second] of pairs) {
        await expect
          .poll(async () => {
            const [a, b] = await Promise.all([first!.boundingBox(), second!.boundingBox()]);
            if (!a || !b) return false;
            return width === 390
              ? Math.abs(a.x - b.x) <= 1 && b.y > a.y
              : Math.abs(a.y - b.y) <= 1 && b.x > a.x;
          })
          .toBe(true);
      }
      await expect(rail.getByRole("textbox", { name: "Lundi" })).toHaveValue("Confirmer");
      await rail.screenshot({ path: info.outputPath(`fields-and-chart-${width}.png`) });
    }
  } finally {
    await session.cleanup();
  }
});

test("proposal tabs resize the card and preserve independent choices", async ({ page }, info) => {
  const html = `<script>
let count=paseo.getState()?.count??1;
function draw(){paseo.render('<div style="width:570px;min-height:320px"><button id="add">Atlas '+count+'</button></div>')}
draw();paseo.on('add','click',()=>{count++;paseo.setState({count});draw()});
</script>`;
  const proposals = [
    {
      title: "Atlas · Vue express",
      summary: "Les prochaines actions par projet.",
      source: `root = Layout([Input("atlasNote","Note Atlas"), HtmlArtifact(${JSON.stringify(html)})])`,
    },
    {
      title: "Boreal · Projet prioritaire",
      summary: "Les priorités de Boreal.",
      source: `root = Layout([Input("borealNote","Note Boreal"), ${Array.from({ length: 30 }, (_, index) => `Text("Priority ${index + 1}")`).join(", ")}])`,
    },
    {
      title: "Cygnus · Toutes les tâches",
      summary: "Les tâches de Cygnus.",
      source: 'root = Layout([Text("Projet Cygnus"), Input("cygnusNote","Note Cygnus")])',
    },
  ];
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-proposals-",
    title: "Proposals",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify(input)}`,
  });
  const client = await connectDaemonClient<DaemonClient>({
    clientIdPrefix: "interactive-proposals",
  });
  try {
    await client.waitForFinish(session.agentId, 15000);
    await client.sendAgentMessage(
      session.agentId,
      `Render synthetic interactive response: ${JSON.stringify(proposals)}`,
    );
    await client.waitForFinish(session.agentId, 15000);
    await page.setViewportSize({ width: 1450, height: 1000 });
    await openAgentRoute(page, session);
    const chat = page.getByTestId("agent-chat-scroll");
    const rails = page.getByTestId("interactive-response-rail");
    const rail = rails.filter({
      has: page.getByRole("button", { name: proposals[0]!.title, exact: true }),
    });
    const atlas = rail.getByRole("button", { name: proposals[0]!.title, exact: true });
    const boreal = rail.getByRole("button", { name: proposals[1]!.title, exact: true });
    const cygnus = rail.getByRole("button", { name: proposals[2]!.title, exact: true });
    await expect(rails).toHaveCount(2);
    await expect(rails.filter({ hasText: input.title })).toHaveCount(1);
    await expect(atlas).toHaveAttribute("aria-pressed", "true");
    await expectRailSize(rail, chat, false);
    const note = rail.getByRole("textbox", { name: "Note Atlas" });
    const visual = rail.frameLocator('iframe[title="HTML visual"]');
    await note.fill("Garder cette note");
    await visual.getByRole("button", { name: "Atlas 1", exact: true }).click();
    await expect(visual.getByRole("button", { name: "Atlas 2", exact: true })).toBeVisible();
    await rail.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("interactive-proposals-atlas.png") });

    const tallCard = (await rail.boundingBox())!;
    await cygnus.click();
    await expect
      .poll(async () => (await rail.boundingBox())!.height)
      .toBeLessThan(tallCard.height / 2);
    expect((await rail.boundingBox())!.width).toBeLessThan(tallCard.width);
    await expect(cygnus).toHaveAttribute("aria-pressed", "true");
    await expect(note).toHaveCount(0);
    await rail.getByRole("textbox", { name: "Note Cygnus" }).fill("Choix Cygnus");
    await expect(rail.getByText("Projet Cygnus", { exact: true })).toBeInViewport();
    await rail.screenshot({ path: info.outputPath("interactive-proposal-short.png") });

    await atlas.press("Enter");
    await expect(note).toHaveValue("Garder cette note");
    await expect(visual.getByRole("button", { name: "Atlas 2", exact: true })).toBeVisible();
    await page.getByTestId("workspace-todos-toggle").filter({ visible: true }).click();
    await expect(page.getByTestId("workspace-todos-panel").filter({ visible: true })).toBeVisible();
    await expectRailSize(rail, chat, false);
    await boreal.click();
    await expect(boreal).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(async () => {
        const [panel, viewport] = await Promise.all([rail.boundingBox(), chat.boundingBox()]);
        return panel!.height - viewport!.height;
      })
      .toBeGreaterThan(0);
    await expectNoVerticalScroll(rail);
    const borealNote = rail.getByRole("textbox", { name: "Note Boreal" });
    await borealNote.scrollIntoViewIfNeeded();
    await expect(borealNote).toBeInViewport();
    await rail.getByRole("button", { name: "Send to agent" }).scrollIntoViewIfNeeded();
    await expect(rail.getByRole("button", { name: "Send to agent" })).toBeInViewport();
    await page.screenshot({ path: info.outputPath("interactive-proposal-long.png") });

    await page.getByTestId("workspace-todos-close").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await cygnus.click();
    await expect(rail.getByRole("textbox", { name: "Note Cygnus" })).toHaveValue("Choix Cygnus");
    await rail.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("interactive-proposals-compact.png") });
    await expect(page.getByText("Selection received:", { exact: false })).toHaveCount(0);
    await rail.getByRole("button", { name: "Send to agent", exact: true }).click();
    await expect(rail.getByRole("button", { name: "Sent", exact: true })).toBeVisible();
    await expect(
      page.getByText('Selection received: {"cygnusNote":"Choix Cygnus"}', { exact: true }),
    ).toBeVisible();
  } finally {
    await client.close();
    await session.cleanup();
  }
});

test("defaults to the first successful proposal live and after reopening", async ({ page }) => {
  const failed = {
    title: "Failed proposal",
    summary: "",
    source: 'root = HtmlArtifact("<p>Failed</p>", "invalid name")',
  };
  const successful = [
    "Confirmation directe",
    "Réglages avant le lancement",
    "Lancer, puis partager",
  ].map((title, index) => ({
    title,
    summary: "",
    source: `root = HtmlArtifact("<p>${title}</p>", "popup-lancement-${index + 1}")`,
  }));
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-recovery-",
    title: "Proposal recovery",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify(failed)}`,
  });
  const client = await connectDaemonClient<DaemonClient>({
    clientIdPrefix: "interactive-recovery",
  });
  try {
    await openAgentRoute(page, session);
    const failure = "Interactive response generation failed.";
    await expect(page.getByText(failure, { exact: true })).toBeVisible();
    await client.sendAgentMessage(
      session.agentId,
      `Render synthetic interactive response: ${JSON.stringify([failed, failed, failed, ...successful])}`,
    );
    const rail = page.getByTestId("interactive-response-rail").last();
    const first = rail.getByRole("button", { name: successful[0]!.title, exact: true });
    const third = rail.getByRole("button", { name: successful[2]!.title, exact: true });
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await third.click();
    await expect(third).toHaveAttribute("aria-pressed", "true");
    await rail.getByRole("button", { name: "Proposal 1", exact: true }).click();
    await expect(rail.getByText(failure, { exact: true }).filter({ visible: true })).toBeVisible();
    await page.reload();
    await expect(first).toHaveAttribute("aria-pressed", "true");
  } finally {
    await client.close();
    await session.cleanup();
  }
});

test("shows the update message when a host lacks interactive responses", async ({ page }) => {
  await page.routeWebSocket(daemonWsRoutePattern(), (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (typeof message === "string") {
        const { type, message: event } = JSON.parse(message);
        if (
          type === "session" &&
          event?.type === "status" &&
          event.payload.status === "server_info"
        ) {
          const { interactiveResponses: _unsupported, ...features } = event.payload.features;
          socket.send(
            JSON.stringify({
              type,
              message: { ...event, payload: { ...event.payload, features } },
            }),
          );
          return;
        }
      }
      socket.send(message);
    });
  });
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-older-host-",
    title: "Interactive response on an older host",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify(input)}`,
  });
  try {
    await openAgentRoute(page, session);
    await expect(page.getByText("Update this host to use interactive responses.")).toBeVisible();
    await expect(page.getByTestId("interactive-response-rail")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Explore further", exact: true })).toHaveCount(0);
  } finally {
    await session.cleanup();
  }
});

test("a failed custom visual can be retried without losing its saved state", async ({ page }) => {
  const html =
    '<script>if(!paseo.getState()?.recovered){paseo.setState({recovered:true});while(true){}}else{paseo.render("<h2>Recovered</h2>")}</script>';
  const source = `root = Layout([HtmlArtifact(${JSON.stringify(html)})])`;
  const session = await seedMockAgentWorkspace({
    repoPrefix: "interactive-retry-",
    title: "Visual retry",
    initialPrompt: `Render synthetic interactive response: ${JSON.stringify({ title: "Visual retry", summary: "Retry the visual", source })}`,
  });
  try {
    await openAgentRoute(page, session);
    const card = page.getByTestId("interactive-response");
    await expect(card.getByRole("alert")).toBeVisible();
    await card.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(
      page
        .frameLocator('iframe[title="HTML visual"]')
        .getByRole("heading", { name: "Recovered", exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("alert")).toHaveCount(0);
  } finally {
    await session.cleanup();
  }
});
