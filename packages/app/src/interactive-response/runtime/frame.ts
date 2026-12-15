import { renderArtifact } from "./render";
/* oxlint-disable unicorn/require-post-message-target-origin -- Worker messages have no target origin; parent messages specify one. */
import { z } from "zod";
import {
  artifactMessage,
  artifactPaletteSchema,
  artifactProgram,
  type ArtifactWidth,
} from "../artifact";

declare const ARTIFACT_WORKER: string;
const configSchema = z.object({
  session: z.string(),
  html: z.string().max(100000),
  initial: z.string().max(65536).optional(),
  disabled: z.boolean(),
  colorScheme: z.enum(["light", "dark"]).default("light"),
  palette: artifactPaletteSchema.optional(),
});
const commandSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("theme"),
    colorScheme: z.enum(["light", "dark"]),
    palette: artifactPaletteSchema.optional(),
  }),
  z.object({ type: z.literal("disabled"), disabled: z.boolean() }),
  z.object({ type: z.literal("flush"), id: z.number().int().nonnegative() }),
  z.object({
    type: z.literal("viewport"),
    visible: z.boolean(),
    availableWidth: z.number().int().positive().optional(),
  }),
]);
const config = configSchema.parse(JSON.parse(document.getElementById("config")!.textContent!));
const root = document.getElementById("visual")!;
let themeKey: string | undefined;
function applyTheme({ colorScheme, palette }: Pick<typeof config, "colorScheme" | "palette">) {
  const key = JSON.stringify([colorScheme, palette]);
  if (key === themeKey) return false;
  themeKey = key;
  const element = document.documentElement;
  element.style.colorScheme = colorScheme;
  element.dataset.paseoTheme = colorScheme;
  for (const [name, value] of Object.entries(palette ?? {}))
    element.style.setProperty(`--paseo-${name}`, value);
  return true;
}
applyTheme(config);
let disabled = config.disabled;
let failed = false;
let ready = false;
let messages = 0;
let windowStart = Date.now();
const workerUrl = URL.createObjectURL(new Blob([ARTIFACT_WORKER], { type: "text/javascript" }));
const worker = new Worker(workerUrl);
URL.revokeObjectURL(workerUrl);
let watchdog = setTimeout(fail, 10000);
function send(message: unknown) {
  const payload = { session: config.session, message };
  window.ReactNativeWebView?.postMessage?.(JSON.stringify(payload));
  if (window.parent !== window) window.parent.postMessage(payload, "*");
}
function fail() {
  if (failed) return;
  failed = true;
  clearTimeout(watchdog);
  worker.terminate();
  root.replaceChildren();
  send({ type: "error" });
}
let visible = false;
let availableWidth: number | undefined;
let contentRevision = 0;
let measuredWidth: ArtifactWidth | undefined;
let measuredHeight = -1;
let measurement = 0;
function measureSize() {
  cancelAnimationFrame(measurement);
  measurement = requestAnimationFrame(() => {
    if (failed || !ready || !visible || window.innerWidth === 0) return;
    const body = getComputedStyle(document.body);
    const verticalMargins =
      (parseFloat(body.marginTop) || 0) + (parseFloat(body.marginBottom) || 0);
    const height = Math.max(
      1,
      Math.min(32768, Math.ceil(Math.max(root.offsetHeight, root.scrollHeight) + verticalMargins)),
    );
    if (height !== measuredHeight) {
      measuredHeight = height;
      send({ type: "height", pixels: height });
    }

    if (availableWidth === undefined) return;

    // Measure intrinsic width under the currently active responsive styles.
    const viewportWidth = window.innerWidth;
    root.style.width = "max-content";
    root.style.maxWidth = "none";
    const margins = (parseFloat(body.marginLeft) || 0) + (parseFloat(body.marginRight) || 0);
    const pixels = Math.min(
      32768,
      Math.ceil(Math.max(root.offsetWidth, root.scrollWidth) + margins),
    );
    root.style.removeProperty("width");
    root.style.removeProperty("max-width");
    if (
      measuredWidth?.pixels === pixels &&
      measuredWidth.viewportWidth === viewportWidth &&
      measuredWidth.availableWidth === availableWidth &&
      measuredWidth.contentRevision === contentRevision
    )
      return;
    measuredWidth = { type: "width", pixels, viewportWidth, availableWidth, contentRevision };
    send(measuredWidth);
  });
}
let viewportWidth = window.innerWidth;
let viewportHeight = window.innerHeight;
const resizeObserver = new ResizeObserver(() => {
  // A host height update can resize vh-based content. Do not feed it back into the host.
  const heightChanged = viewportHeight !== window.innerHeight;
  const widthChanged = viewportWidth !== window.innerWidth;
  viewportWidth = window.innerWidth;
  viewportHeight = window.innerHeight;
  if (!heightChanged || widthChanged) measureSize();
});
resizeObserver.observe(root);
function contentChanged() {
  contentRevision++;
  measureSize();
}
root.addEventListener("load", contentChanged, true);
root.addEventListener("toggle", contentChanged, true);
let renderedMarkup: string | undefined;
function render(markup: string) {
  renderArtifact(root, markup);
  root.inert = disabled;
  if (markup !== renderedMarkup) {
    renderedMarkup = markup;
    contentChanged();
  } else measureSize();
}
const renderSchema = z.object({ type: z.literal("render"), markup: z.string().max(100000) });
worker.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (failed) return;
  try {
    if (Date.now() - windowStart > 1000) {
      windowStart = Date.now();
      messages = 0;
    }
    if (++messages > 120) throw new Error("Message limit");
    const renderMessage = renderSchema.safeParse(event.data);
    if (renderMessage.success) {
      render(renderMessage.data.markup);
      return;
    }
    const message = artifactMessage(event.data);
    if (message.type === "error") {
      fail();
      return;
    }
    if (message.type === "ready") {
      ready = true;
      clearTimeout(watchdog);
    }
    if (message.type === "flushed") clearTimeout(watchdog);
    send(message);
  } catch {
    fail();
  }
});
worker.addEventListener("error", fail);
function receive(raw: unknown) {
  if (failed) return;
  const parsed = z
    .object({ session: z.literal(config.session), command: commandSchema })
    .safeParse(raw);
  if (!parsed.success) return;
  const command = parsed.data.command;
  if (command.type === "disabled") {
    disabled = command.disabled;
    root.inert = disabled;
  } else if (command.type === "theme") {
    if (applyTheme(command)) contentChanged();
  } else if (command.type === "viewport") {
    visible = command.visible;
    availableWidth = command.availableWidth;
    // The host may have discarded measurements queued while switching tabs.
    measuredWidth = undefined;
    measuredHeight = -1;
    measureSize();
  } else if (ready) {
    worker.postMessage(command);
    watchdog = setTimeout(fail, 2000);
  }
}
window.__PASEO_ARTIFACT_RECEIVE__ = receive;
window.addEventListener("message", (event) => {
  if (event.source === window.parent) receive(event.data);
});
for (const type of ["click", "input", "change"] as const) {
  root.addEventListener(type, (event) => {
    if (disabled || failed || !ready) return;
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest("[id]");
    if (!target || !root.contains(target)) return;
    const control =
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement;
    const value = control ? target.value : "";
    const checked = target instanceof HTMLInputElement && target.checked;
    worker.postMessage({ type: "event", event: { id: target.id, type, value, checked } });
  });
}
window.addEventListener("pagehide", () => {
  resizeObserver.disconnect();
  worker.terminate();
  clearTimeout(watchdog);
});
try {
  const program = artifactProgram(config.html);
  render(program.markup);
  if (program.scripts.length > 0) {
    // Keep the sanitized base styles before the replaceable styles from each draw.
    document.head.append(...root.querySelectorAll("style"));
  }
  worker.postMessage({ type: "init", scripts: program.scripts, initial: config.initial });
} catch {
  fail();
}

declare global {
  interface Window {
    __PASEO_ARTIFACT_RECEIVE__?: (message: unknown) => void;
  }
}
