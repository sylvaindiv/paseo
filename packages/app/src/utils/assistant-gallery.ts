import { createAssistantMarkdownParser } from "@/utils/assistant-markdown-parser";
import { splitMarkdownBlocks } from "@/utils/split-markdown-blocks";

export interface AssistantGalleryImage {
  index: number;
  source: string;
  alt?: string;
  caption?: string;
}

interface AssistantDisplayBlock {
  text: string;
  gallery?: AssistantGalleryImage[];
}

const parser = createAssistantMarkdownParser();
const CAPTION_MAX_LENGTH = 100;
export const ASSISTANT_GALLERY_GAP = 12;
const PORTRAIT_MAX_WIDTH = 280;
const PORTRAIT_COLUMN_MIN_WIDTH = 240;
const LANDSCAPE_MAX_WIDTH = 560;
const GALLERY_HEIGHT_FRACTION = 0.7;
export const ASSISTANT_GALLERY_PLACEHOLDER_RATIO = 2 / 3;

export function getAssistantGalleryImageSize(
  aspectRatio: number,
  availableWidth: number,
  viewportHeight: number,
) {
  const preferredWidth = Math.min(
    availableWidth,
    aspectRatio <= 1 ? PORTRAIT_MAX_WIDTH : LANDSCAPE_MAX_WIDTH,
    viewportHeight * GALLERY_HEIGHT_FRACTION * aspectRatio,
  );
  if (aspectRatio > 1 || preferredWidth <= 0) {
    return { width: preferredWidth, height: preferredWidth / aspectRatio };
  }
  const columnMinWidth = Math.min(preferredWidth, PORTRAIT_COLUMN_MIN_WIDTH);
  const columns = Math.max(
    1,
    Math.floor((availableWidth + ASSISTANT_GALLERY_GAP) / (columnMinWidth + ASSISTANT_GALLERY_GAP)),
  );
  // onLayout rounds the rail width. Leave room for subpixel differences at the wrap boundary.
  const rowWidth = columns > 1 ? availableWidth - 1 : availableWidth;
  const columnWidth = Math.floor((rowWidth - (columns - 1) * ASSISTANT_GALLERY_GAP) / columns);
  const width = Math.min(preferredWidth, columnWidth);
  return { width, height: width / aspectRatio };
}

type StandaloneImage = Pick<AssistantGalleryImage, "source" | "alt">;

function readStandaloneImages(line: string): StandaloneImage[] | null {
  if (!line.includes("![")) return null;
  const tokens = parser.parseInline(line, {})[0]?.children ?? [];
  const images: StandaloneImage[] = [];
  for (const token of tokens) {
    if (token.type === "text" && !token.content.trim()) continue;
    const source = token.type === "image" ? token.attrGet("src") : null;
    if (!source) return null;
    images.push({ source, alt: token.content });
  }
  return images.length ? images : null;
}

function isShortCaption(line: string): boolean {
  const text = line.trim();
  return (
    text.length > 0 &&
    text.length <= CAPTION_MAX_LENGTH &&
    !text.includes("![") &&
    !/[.!?…。？！]$/.test(text)
  );
}

export function splitAssistantDisplayBlocks(markdown: string): AssistantDisplayBlock[] {
  const blocks = splitMarkdownBlocks(markdown);
  if (!markdown.includes("![")) return blocks.map((text) => ({ text }));

  const rows: AssistantDisplayBlock[] = [];
  let gallery: AssistantGalleryImage[] | undefined;
  let galleryText = "";
  let canAddCaption = false;

  function flushGallery() {
    if (gallery) rows.push({ text: galleryText, gallery });
    gallery = undefined;
    galleryText = "";
    canAddCaption = false;
  }

  for (const block of blocks) {
    if (!gallery && !block.includes("![")) {
      rows.push({ text: block });
      continue;
    }
    const tokens = parser.parse(block, {});
    if (tokens.length !== 3 || tokens[0]?.type !== "paragraph_open") {
      flushGallery();
      rows.push({ text: block });
      continue;
    }

    const lines = block.split("\n");
    let prose: string[] = [];
    function flushProse() {
      if (prose.length) rows.push({ text: prose.join("\n") });
      prose = [];
    }

    for (const [index, line] of lines.entries()) {
      const images = readStandaloneImages(line);
      const separator = index === 0 ? "\n\n" : "\n";
      if (images) {
        flushProse();
        gallery ??= [];
        galleryText += galleryText ? separator + line : line;
        for (const image of images) gallery.push({ ...image, index: gallery.length });
        canAddCaption = images.length === 1;
      } else if (gallery && canAddCaption && isShortCaption(line)) {
        // A standalone caption may follow on the next line or in its own short paragraph.
        const endsParagraph = index === lines.length - 1 || readStandaloneImages(lines[index + 1]!);
        if (endsParagraph) {
          gallery[gallery.length - 1]!.caption = line;
          galleryText += separator + line;
          canAddCaption = false;
          continue;
        }
        flushGallery();
        prose.push(line);
      } else {
        flushGallery();
        prose.push(line);
      }
    }
    flushProse();
  }
  flushGallery();
  return rows;
}
