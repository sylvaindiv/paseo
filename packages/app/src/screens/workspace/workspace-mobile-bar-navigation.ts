import type { ActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";

export const WORKSPACE_MOBILE_BAR_HOST = "workspace-mobile-bar";
export const MOBILE_BAR_CONTROL_HEIGHT = 46;
export const MOBILE_BAR_PADDING = 3;
export const MOBILE_BAR_BORDER_WIDTH = 1;

export function getMobileBarHeight(safeBottom: number) {
  return (
    MOBILE_BAR_CONTROL_HEIGHT +
    MOBILE_BAR_BORDER_WIDTH +
    MOBILE_BAR_PADDING +
    Math.max(MOBILE_BAR_PADDING, safeBottom)
  );
}

export type MobileBarMenu = "tabs" | "actions";
let request: { menu: MobileBarMenu; workspace: ActiveWorkspaceSelection } | null = null;

export function requestMobileBarMenu(menu: MobileBarMenu, workspace: ActiveWorkspaceSelection) {
  request = { menu, workspace };
}

export function takeMobileBarMenuRequest(
  menu: MobileBarMenu,
  serverId: string,
  workspaceId: string,
) {
  if (!request || request.menu !== menu) return false;
  const { workspace } = request;
  request = null;
  return workspace.serverId === serverId && workspace.workspaceId === workspaceId;
}
