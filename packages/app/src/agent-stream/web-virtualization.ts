import {
  getAssistantImageMetadata,
  type AssistantImageContext,
} from "@/utils/assistant-image-metadata";
import {
  ASSISTANT_GALLERY_GAP,
  ASSISTANT_GALLERY_PLACEHOLDER_RATIO,
  type AssistantGalleryImage,
  getAssistantGalleryImageSize,
} from "@/utils/assistant-gallery";
import type { StreamItem } from "@/types/stream";
import { estimateAssistantMessageHeightFromCache } from "@/utils/assistant-message-height-estimate";
import {
  DEFAULT_MOUNTED_RECENT_STREAM_ITEMS,
  findMountedWindowStart,
  getMountedRecentStreamItems,
} from "./history-window";

export const DEFAULT_WEB_PARTIAL_VIRTUALIZATION_THRESHOLD = 100;
export const DEFAULT_WEB_MOUNTED_RECENT_STREAM_ITEMS = DEFAULT_MOUNTED_RECENT_STREAM_ITEMS;
const COLLAPSED_TOOL_SEQUENCE_ROW_HEIGHT_ESTIMATE = 40;

type BottomAnchorE2ETestGlobals = typeof globalThis & {
  __PASEO_E2E_WEB_PARTIAL_VIRTUALIZATION_THRESHOLD?: unknown;
};

function readPositiveIntegerOverride(value: unknown): number | null {
  if (!Number.isFinite(value)) {
    return null;
  }
  const normalized = Math.trunc(value as number);
  return normalized > 0 ? normalized : null;
}

export function getWebPartialVirtualizationThreshold(): number {
  const override = readPositiveIntegerOverride(
    (globalThis as BottomAnchorE2ETestGlobals).__PASEO_E2E_WEB_PARTIAL_VIRTUALIZATION_THRESHOLD,
  );
  return override ?? DEFAULT_WEB_PARTIAL_VIRTUALIZATION_THRESHOLD;
}

export function getWebMountedRecentStreamItems(): number {
  return getMountedRecentStreamItems();
}

export interface IndexedStreamItem {
  item: StreamItem;
  index: number;
}

export interface WebVirtualizedHistoryWindow {
  virtualizedEntries: IndexedStreamItem[];
  mountedEntries: IndexedStreamItem[];
}

interface StreamItemHeightEstimateInput {
  item: StreamItem;
  contentMaxWidth: number;
  imageContext?: AssistantImageContext;
  viewportWidth?: number;
  viewportHeight?: number;
}

function estimateGalleryHeight(
  gallery: AssistantGalleryImage[],
  viewportWidth: number,
  viewportHeight: number,
  imageContext?: AssistantImageContext,
): number {
  const availableWidth = Math.max(1, viewportWidth - 24);
  let rowWidth = 0;
  let rowHeight = 0;
  let totalHeight = 24;
  for (const { source, caption } of gallery) {
    const aspectRatio =
      getAssistantImageMetadata({ source, ...imageContext })?.aspectRatio ??
      ASSISTANT_GALLERY_PLACEHOLDER_RATIO;
    const { width, height } = getAssistantGalleryImageSize(
      aspectRatio,
      availableWidth,
      viewportHeight,
    );
    if (rowWidth > 0 && rowWidth + ASSISTANT_GALLERY_GAP + width > availableWidth) {
      totalHeight += rowHeight + ASSISTANT_GALLERY_GAP;
      rowWidth = 0;
      rowHeight = 0;
    }
    rowWidth += (rowWidth ? ASSISTANT_GALLERY_GAP : 0) + width;
    rowHeight = Math.max(rowHeight, height + (caption ? 24 : 0));
  }
  return Math.ceil(totalHeight + rowHeight);
}

export function estimateStreamItemHeight({
  item,
  contentMaxWidth,
  imageContext,
  viewportWidth = contentMaxWidth,
  viewportHeight = 800,
}: StreamItemHeightEstimateInput): number {
  switch (item.kind) {
    case "user_message":
      return item.images && item.images.length > 0 ? 220 : 96;
    case "assistant_message":
      if (item.gallery) {
        return estimateGalleryHeight(item.gallery, viewportWidth, viewportHeight, imageContext);
      }
      return (
        estimateAssistantMessageHeightFromCache({
          markdown: item.text,
          contentMaxWidth,
          imageContext,
        }) ?? 220
      );
    case "tool_call":
      return COLLAPSED_TOOL_SEQUENCE_ROW_HEIGHT_ESTIMATE;
    case "thought":
      return COLLAPSED_TOOL_SEQUENCE_ROW_HEIGHT_ESTIMATE;
    case "todo_list":
      return 144;
    case "notification":
      return 88;
    case "compaction":
      return 72;
    default:
      return 120;
  }
}

export { findMountedWindowStart };

export function splitWebVirtualizedHistory(input: {
  entries: IndexedStreamItem[];
  minMountedCount: number;
}): WebVirtualizedHistoryWindow {
  const startIndex = findMountedWindowStart({
    items: input.entries.map((entry) => entry.item),
    minMountedCount: input.minMountedCount,
  });
  return {
    virtualizedEntries: input.entries.slice(0, startIndex),
    mountedEntries: input.entries.slice(startIndex),
  };
}
