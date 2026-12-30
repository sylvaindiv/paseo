export type WorkspaceTabCloseButtonPolicy = "all";

export const TERMINAL_TAB_WIDTH = 52;

export interface WorkspaceTabLayoutMetrics {
  fitContent?: boolean;
  rowHorizontalInset: number;
  actionsReservedWidth: number;
  rowPaddingHorizontal: number;
  tabGap: number;
  minTabWidth: number;
  maxTabWidth: number;
  tabIconWidth: number;
  tabContentGap: number;
  tabHorizontalPadding: number;
  closeButtonWidth: number;
}

export interface WorkspaceTabLayoutInput {
  variant?: "workspace" | "browser";
  viewportWidth: number;
  /** Null represents an icon-only terminal with no label to measure. */
  tabLabelWidths: (number | null)[];
  metrics: WorkspaceTabLayoutMetrics;
}

export interface WorkspaceTabLayoutItem {
  width: number;
  showLabel: boolean;
}

export interface WorkspaceTabLayoutResult {
  items: WorkspaceTabLayoutItem[];
  closeButtonPolicy: WorkspaceTabCloseButtonPolicy;
  requiresHorizontalScrollFallback: boolean;
}

export function retainWorkspaceTabMeasuredWidth(
  currentWidth: number,
  measuredWidth: number,
): number {
  if (measuredWidth <= 0 || Math.abs(currentWidth - measuredWidth) <= 1) {
    return currentWidth;
  }
  return measuredWidth;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

export function computeWorkspaceTabLayout(
  input: WorkspaceTabLayoutInput,
): WorkspaceTabLayoutResult {
  const tabCount = input.tabLabelWidths.length;
  if (tabCount === 0) {
    return {
      items: [],
      closeButtonPolicy: "all",
      requiresHorizontalScrollFallback: false,
    };
  }

  const availableWidth = Math.max(
    0,
    input.viewportWidth - input.metrics.rowHorizontalInset * 2 - input.metrics.actionsReservedWidth,
  );
  const rowOverhead =
    input.metrics.rowPaddingHorizontal * 2 + Math.max(tabCount - 1, 0) * input.metrics.tabGap;
  const availableTabsWidth = Math.max(0, availableWidth - rowOverhead);
  const tabChromeWidth =
    input.metrics.tabIconWidth +
    input.metrics.tabContentGap +
    input.metrics.tabHorizontalPadding * 2 +
    input.metrics.closeButtonWidth;
  if (input.metrics.fitContent) {
    const items = input.tabLabelWidths.map((labelWidth) =>
      labelWidth === null
        ? { width: TERMINAL_TAB_WIDTH, showLabel: false }
        : { width: Math.ceil(tabChromeWidth + labelWidth), showLabel: true },
    );
    return {
      items,
      closeButtonPolicy: "all",
      requiresHorizontalScrollFallback:
        items.reduce((total, item) => total + item.width, 0) > availableTabsWidth,
    };
  }
  const minimumWidths = input.tabLabelWidths.map((labelWidth) =>
    labelWidth === null ? TERMINAL_TAB_WIDTH : input.metrics.minTabWidth,
  );
  const naturalWidths = input.tabLabelWidths.map((labelWidth) =>
    labelWidth === null
      ? TERMINAL_TAB_WIDTH
      : clamp(tabChromeWidth + labelWidth, input.metrics.minTabWidth, input.metrics.maxTabWidth),
  );
  const naturalTotalWidth = naturalWidths.reduce((total, width) => total + width, 0);
  const minimumTotalWidth = minimumWidths.reduce((total, width) => total + width, 0);
  const requiresHorizontalScrollFallback = availableTabsWidth < minimumTotalWidth;

  let resolvedWidths = naturalWidths;
  if (input.variant === "browser") {
    resolvedWidths = Array.from({ length: tabCount }, () =>
      clamp(availableTabsWidth / tabCount, input.metrics.minTabWidth, input.metrics.maxTabWidth),
    );
  } else if (requiresHorizontalScrollFallback) {
    resolvedWidths = minimumWidths;
  } else if (naturalTotalWidth > availableTabsWidth) {
    const widthToRemove = naturalTotalWidth - availableTabsWidth;
    const shrinkCapacity = naturalTotalWidth - minimumTotalWidth;
    const shrinkRatio = widthToRemove / shrinkCapacity;
    resolvedWidths = naturalWidths.map(
      (width, index) => width - (width - minimumWidths[index]!) * shrinkRatio,
    );
  }

  return {
    items: resolvedWidths.map((resolvedWidth, index) => {
      if (input.tabLabelWidths[index] === null) {
        return { width: TERMINAL_TAB_WIDTH, showLabel: false };
      }
      const width = Math.round(resolvedWidth);
      return { width, showLabel: width > tabChromeWidth };
    }),
    closeButtonPolicy: "all",
    requiresHorizontalScrollFallback,
  };
}
