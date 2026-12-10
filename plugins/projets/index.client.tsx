import { projectKeyboardShortcuts } from "./client/keyboard-shortcuts.js";
import {
  type PluginClientContext,
  type PluginScreenProps,
  type PluginSidebarItemProps,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { Text } from "react-native";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { TaskCapture } from "./client/task-capture.js";
import { CaptureSettings } from "./client/capture-settings.js";
import {
  LegacyProjectContextSettings,
  ProjectContextSettings,
} from "./client/project-context-settings.js";
import { useCallback, useMemo, useState } from "react";
import { SequenceBoard } from "./client/sequence-board.js";
import { BoardWindow, BoardWindowButton } from "./client/board-window.js";
import { registerWhiteboardPanel } from "./client/whiteboard/panel.js";

const rowStyle = `
.projectRowActions { display:flex; align-items:center; }
.projectRowActions button { display:grid; place-items:center; }
.projectsCaptureRow .projectRowActions button { opacity:0; padding:0; width:26px; height:26px; border:0; border-radius:5px; background:transparent; color:inherit; font:18px system-ui; cursor:pointer }
.projectsCaptureRow:hover .projectRowActions button,.projectsCaptureRow:focus-within .projectRowActions button { opacity:1 }
.projectsCaptureRow .projectRowActions button:hover { background:#8882 }
@media (hover:none),(pointer:coarse){.projectsCaptureRow .projectRowActions button{opacity:1}}
`;
const rocketStyle = { fontSize: 16, lineHeight: 20 } as const;

// COMPAT(projectSettingsSection): added in v0.11.1, remove after 2027-03-09.
function LegacyCaptureSettings(props: PluginSurfaceProps) {
  return (
    <>
      <CaptureSettings {...props} />
      <LegacyProjectContextSettings key={props.host.id} host={props.host} />
    </>
  );
}

function ProjectsIcon() {
  return (
    <Text accessible={false} style={rocketStyle}>
      🚀
    </Text>
  );
}

function ProjectsRow({ currentScreen, openScreen, host, layout }: PluginSidebarItemProps) {
  const active = currentScreen?.screenId === "main";
  const web = layout.platform === "web";
  const [show, setShow] = useState(false);
  const openCapture = useCallback(() => setShow(true), []);
  const closeCapture = useCallback(() => setShow(false), []);
  const open = useCallback(() => {
    if (!active) openScreen({ screenId: "main" });
  }, [active, openScreen]);
  const actions = useMemo(
    () => (
      <div className="projectRowActions">
        <button
          type="button"
          className="projectsCaptureAdd"
          aria-label="Ajouter des tâches"
          title="Ajouter des tâches"
          onClick={openCapture}
        >
          +
        </button>
        <BoardWindowButton hostId={host.id} />
      </div>
    ),
    [openCapture, host.id],
  );
  if (!web) return <SidebarRow icon={ProjectsIcon} active={active} onPress={open} />;

  return (
    <div className="projectsCaptureRow">
      <style>{rowStyle}</style>
      <SidebarRow icon={ProjectsIcon} active={active} onPress={open} trailing={actions} />
      {show && <TaskCapture key={host.id} hostId={host.id} close={closeCapture} />}
    </div>
  );
}

export default function contribute(client: PluginClientContext) {
  const removeWhiteboard = registerWhiteboardPanel(client);
  const removeShortcuts = projectKeyboardShortcuts.map((shortcut) =>
    client.addKeyboardShortcut?.(shortcut),
  );
  const removeScreen = client.addScreen({
    id: "main",
    title: "Projets",
    Component: function ProjectSurface(props: PluginScreenProps) {
      if (!props.isFocused) return null;
      const board = <SequenceBoard {...props} />;
      return props.params.fenetre === "projets" ? <BoardWindow>{board}</BoardWindow> : board;
    },
  });
  const removeCapture = client.addScreen({
    id: "desktop-capture",
    title: "Ajouter des tâches",
    Component: function DesktopTaskCapture({ host, desktopCapture }: PluginScreenProps) {
      if (!desktopCapture) return null;
      return <TaskCapture hostId={host.id} close={desktopCapture.close} capture={desktopCapture} />;
    },
  });
  const removeProjectSettings = client.addProjectSettingsSection?.({
    id: "things-local",
    Component: ProjectContextSettings,
  });
  const removeSettings = client.addSettingsScreen({
    id: "capture",
    title: "Projets",
    icon: "PanelsTopLeft",
    Component: removeProjectSettings ? CaptureSettings : LegacyCaptureSettings,
  });
  const removeRow = client.addSidebarFooterItem({
    id: "main",
    title: "Projets",
    placement: "before-opendesign",
    Component: ProjectsRow,
  });
  return () => {
    removeWhiteboard();
    for (const remove of removeShortcuts) remove?.();
    removeCapture();
    removeProjectSettings?.();
    removeSettings();
    removeRow();
    removeScreen();
  };
}
