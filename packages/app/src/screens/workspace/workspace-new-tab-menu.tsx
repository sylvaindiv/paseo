import { useCallback, useMemo, type ComponentType, type ReactElement } from "react";
import { View } from "react-native";
import { withUnistyles } from "react-native-unistyles";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Shortcut } from "@/components/ui/shortcut";
import { TerminalProfileIcon } from "@/components/terminal-profile-icon";
import { useShortcutKeys } from "@/hooks/use-shortcut-keys";
import type { Theme } from "@/styles/theme";
import {
  useWorkspaceTabLaunchCatalog,
  type WorkspaceTabLaunchItem,
  type WorkspaceTabLaunchPurpose,
} from "@/workspace-tabs/launcher";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";
import type { PaneHost } from "@/panels/panel-manifest";
import type { PanelIconProps } from "@/panels/panel-registry";

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function LaunchItemIconGlyph({
  Icon,
  color = "",
}: {
  Icon: ComponentType<PanelIconProps>;
  color?: string;
}) {
  return <Icon size={14} color={color} />;
}

const ThemedLaunchItemIconGlyph = withUnistyles(LaunchItemIconGlyph);

function LaunchItemIcon({ item }: { item: WorkspaceTabLaunchItem }): ReactElement | null {
  if (item.Icon) {
    return <ThemedLaunchItemIconGlyph Icon={item.Icon} uniProps={mutedColorMapping} />;
  }
  if (item.terminalIconKey) {
    return (
      <View>
        <TerminalProfileIcon iconKey={item.terminalIconKey} size={14} />
      </View>
    );
  }
  return null;
}

function WorkspaceNewTabMenuItem({
  item,
  paneId,
  onLaunch,
}: {
  item: WorkspaceTabLaunchItem;
  paneId?: string;
  onLaunch?: () => void;
}) {
  const leading = useMemo(() => <LaunchItemIcon item={item} />, [item]);
  const trailing = useMemo(
    () =>
      item.shortcutActionId ? <LaunchItemShortcut actionId={item.shortcutActionId} /> : undefined,
    [item.shortcutActionId],
  );
  const handleSelect = useCallback(() => {
    item.launch({ kind: "open", paneId });
    onLaunch?.();
  }, [item, onLaunch, paneId]);

  return (
    <DropdownMenuItem
      testID={`workspace-new-tab-menu-${item.id}`}
      leading={leading}
      trailing={trailing}
      disabled={item.disabled}
      onSelect={handleSelect}
    >
      {item.label}
    </DropdownMenuItem>
  );
}

function LaunchItemShortcut({ actionId }: { actionId: string }) {
  const keys = useShortcutKeys(actionId);
  return keys ? <Shortcut chord={keys} /> : null;
}

interface WorkspaceNewTabMenuItemsProps {
  serverId: string;
  purpose: WorkspaceTabLaunchPurpose;
  host: PaneHost;
  panePanelKinds?: readonly WorkspaceTabTarget["kind"][];
  paneId?: string;
  onLaunch?: () => void;
}

export function WorkspaceNewTabMenuItems({
  serverId,
  purpose,
  host,
  panePanelKinds,
  paneId,
  onLaunch,
}: WorkspaceNewTabMenuItemsProps) {
  const groups = useWorkspaceTabLaunchCatalog({
    serverId,
    purpose,
    host,
    surface: "menu",
    panePanelKinds,
  });

  return groups.map((group, index) => (
    <View key={group.id}>
      {index > 0 ? <DropdownMenuSeparator /> : null}
      {group.label ? <DropdownMenuLabel>{group.label}</DropdownMenuLabel> : null}
      {group.items.map((item) => (
        <WorkspaceNewTabMenuItem key={item.id} item={item} paneId={paneId} onLaunch={onLaunch} />
      ))}
      {group.accessory ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            testID={`workspace-new-tab-menu-${group.accessory.id}`}
            onSelect={group.accessory.run}
          >
            {group.accessory.label}
          </DropdownMenuItem>
        </>
      ) : null}
    </View>
  ));
}

export function WorkspaceNewTabMenuContent(props: WorkspaceNewTabMenuItemsProps) {
  return (
    <DropdownMenuContent
      side="bottom"
      align="start"
      offset={4}
      minWidth={200}
      testID="workspace-new-tab-menu"
    >
      <WorkspaceNewTabMenuItems {...props} />
    </DropdownMenuContent>
  );
}
