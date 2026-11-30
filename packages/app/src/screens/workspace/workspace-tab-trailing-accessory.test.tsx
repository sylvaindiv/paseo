/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { useCallback, useState } from "react";
import { act, fireEvent } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorkspaceTabMenuEntries } from "@/screens/workspace/workspace-tab-menu";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import {
  MobileTabMenuItems,
  MobileTabTrailingAccessory,
} from "@/screens/workspace/workspace-tab-trailing-accessory";

void testI18n;

const { mockTheme } = vi.hoisted(() => ({
  mockTheme: {
    colors: { foregroundMuted: "#aaa", surface2: "#222" },
    borderRadius: { md: 6 },
    fontSize: { xs: 11 },
  },
}));

vi.mock("lucide-react-native", () => {
  const StubIcon = () => null;
  return {
    ArrowLeftToLine: StubIcon,
    ArrowRightToLine: StubIcon,
    Copy: StubIcon,
    CopyX: StubIcon,
    Ellipsis: StubIcon,
    Pencil: StubIcon,
    RotateCw: StubIcon,
    X: StubIcon,
  };
});

vi.mock("react-native-unistyles", () => ({
  StyleSheet: {
    create: (factory: unknown) =>
      typeof factory === "function" ? (factory as (theme: unknown) => unknown)(mockTheme) : factory,
  },
  withUnistyles:
    (Component: React.ComponentType<Record<string, unknown>>) =>
    ({
      uniProps,
      ...rest
    }: { uniProps?: (theme: unknown) => Record<string, unknown> } & Record<string, unknown>) => {
      const themed = uniProps ? uniProps(mockTheme) : {};
      return React.createElement(Component, { ...rest, ...themed });
    },
}));

vi.mock("react-native", () => ({
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Pressable: ({
    children,
    testID,
    onPress,
  }: {
    children: React.ReactNode;
    testID: string;
    onPress: () => void;
  }) => (
    <button type="button" onClick={onPress} data-testid={testID}>
      {children}
    </button>
  ),
}));

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenuSeparator: () => <div role="separator" />,
  DropdownMenuItem: ({
    children,
    onSelect,
    testID,
  }: {
    children: React.ReactNode;
    onSelect?: () => void;
    testID?: string;
  }) => (
    <button type="button" data-testid={testID} onClick={onSelect}>
      {children}
    </button>
  ),
}));

function agentTab(): WorkspaceTabDescriptor {
  return {
    key: "agent_123",
    tabId: "agent_123",
    kind: "agent",
    target: { kind: "agent", agentId: "agent-123" },
  };
}

function terminalTab(): WorkspaceTabDescriptor {
  return {
    key: "terminal_abc",
    tabId: "terminal_abc",
    kind: "terminal",
    target: { kind: "terminal", terminalId: "terminal-abc" },
  };
}

function renderAccessory(
  tab: WorkspaceTabDescriptor,
  onRenameTab: (tab: WorkspaceTabDescriptor) => void,
): { base: string; unmount: () => void } {
  const base = `workspace-tab-menu-${tab.tabId}`;
  const menuEntries = buildWorkspaceTabMenuEntries({
    surface: "mobile",
    tab,
    index: 0,
    tabCount: 2,
    menuTestIDBase: base,
    onCopyResumeCommand: vi.fn(),
    onCopyAgentId: vi.fn(),
    onCopyTerminalId: vi.fn(),
    onCopyFilePath: vi.fn(),
    onReloadAgent: vi.fn(),
    onRenameTab,
    onCloseTab: vi.fn(),
    onCloseTabsBefore: vi.fn(),
    onCloseTabsAfter: vi.fn(),
    onCloseOtherTabs: vi.fn(),
  });

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  function TabsMenuFixture() {
    const [open, setOpen] = useState(false);
    const openMenu = useCallback(() => setOpen(true), []);
    return open ? (
      <MobileTabMenuItems entries={menuEntries} />
    ) : (
      <MobileTabTrailingAccessory
        menuTestIDBase={base}
        presentationLabel="My session"
        onOpen={openMenu}
      />
    );
  }
  act(() => {
    root.render(<TabsMenuFixture />);
  });
  return {
    base,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("MobileTabTrailingAccessory", () => {
  let current: { unmount: () => void } | null = null;

  beforeEach(() => {
    vi.stubGlobal("React", React);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
  });

  afterEach(() => {
    current?.unmount();
    current = null;
    vi.unstubAllGlobals();
  });

  it("reaches Rename for an agent session", () => {
    const onRenameTab = vi.fn();
    const rendered = renderAccessory(agentTab(), onRenameTab);
    current = rendered;

    fireEvent.click(
      document.querySelector(`[data-testid="${rendered.base}-trigger"]`) as HTMLElement,
    );
    const renameButton = document.querySelector(`[data-testid="${rendered.base}-rename"]`);
    expect(renameButton).not.toBeNull();
    fireEvent.click(renameButton as HTMLElement);

    expect(onRenameTab).toHaveBeenCalledTimes(1);
    expect(onRenameTab).toHaveBeenCalledWith(agentTab());
  });

  it("reaches Rename for a terminal session", () => {
    const onRenameTab = vi.fn();
    const rendered = renderAccessory(terminalTab(), onRenameTab);
    current = rendered;
    fireEvent.click(
      document.querySelector(`[data-testid="${rendered.base}-trigger"]`) as HTMLElement,
    );

    const renameButton = document.querySelector(`[data-testid="${rendered.base}-rename"]`);
    expect(renameButton).not.toBeNull();
    fireEvent.click(renameButton as HTMLElement);

    expect(onRenameTab).toHaveBeenCalledWith(terminalTab());
  });
});
