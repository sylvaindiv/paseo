import type { AgentLauncherSettings } from "@getpaseo/protocol/desktop-agent-launcher";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Unmatched } from "expo-router";
import { createStore } from "zustand/vanilla";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { isWeb } from "@/constants/platform";
import { getDesktopHost, type DesktopHostBridge } from "@/desktop/host";
import { hasActiveWebOverlay } from "@/lib/overlay-root";
import { NewWorkspaceScreen } from "@/screens/new-workspace-screen";
import { useDesktopSettings, useDesktopSettingsEvents } from "@/desktop/settings/desktop-settings";
import { useLocalDaemonServerIdState } from "@/hooks/use-is-local-daemon";
import { generateDraftId } from "@/stores/draft-keys";

export default function AgentLauncherRoute() {
  const bridge = getDesktopHost()?.agentLauncher;
  if (!bridge) return <Unmatched />;
  return (
    <HostRouteBootstrapBoundary>
      <AgentLauncher {...bridge} />
    </HostRouteBootstrapBoundary>
  );
}

function AgentLauncher({
  hide,
  ignoreMouse,
  onShown,
  simulate,
}: NonNullable<DesktopHostBridge["agentLauncher"]>) {
  const [draft] = useState(() => createStore<string>(() => ""));
  const [showRequested, setShowRequested] = useState(false);
  const [configuration, setConfiguration] = useState<{
    id: string;
    settings: AgentLauncherSettings;
    localServerId: string | null;
  } | null>(null);
  useDesktopSettingsEvents(true);
  const { settings, isLoading } = useDesktopSettings();
  const localDaemon = useLocalDaemonServerIdState();
  const localServerId = localDaemon.status === "resolved" ? localDaemon.serverId : null;
  const waitingForLocalHost = localDaemon.status === "loading" && !settings.agentLauncher.project;
  useEffect(() => {
    if (!showRequested || configuration || isLoading || waitingForLocalHost) return;
    setConfiguration({ id: generateDraftId(), settings: settings.agentLauncher, localServerId });
  }, [
    configuration,
    isLoading,
    localServerId,
    settings.agentLauncher,
    showRequested,
    waitingForLocalHost,
  ]);
  const focusInput = useRef<(() => void) | null>(null);
  const onFocusInput = useCallback((focus: () => void) => {
    focusInput.current = focus;
    if (isWeb && document.visibilityState === "visible" && document.hasFocus()) focus();
  }, []);

  useEffect(() => {
    if (!isWeb) return;
    const focus = () => focusInput.current?.();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || hasActiveWebOverlay())
        return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        void hide();
      } else if (
        event.code === "KeyL" &&
        event.metaKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        focus();
      }
    };
    let ignoringMouse = false;
    const handleMouseMove = (event: MouseEvent) => {
      const target = event.target;
      const overComposer =
        target instanceof Element &&
        Boolean(target.closest('[data-testid="message-input-surface"]'));
      const ignore = !overComposer && !hasActiveWebOverlay();
      if (ignore === ignoringMouse) return;
      ignoringMouse = ignore;
      ignoreMouse(ignore);
    };
    const unsubscribe = onShown(() => {
      ignoringMouse = false;
      setShowRequested(true);
      focus();
    });
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("mousemove", handleMouseMove);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("mousemove", handleMouseMove);
      ignoreMouse(false);
    };
  }, [hide, ignoreMouse, onShown]);

  const agentLauncher = useMemo(
    () =>
      configuration && {
        textSource: { getSnapshot: draft.getState, subscribe: draft.subscribe },
        editText: draft.setState,
        onFocusInput,
        simulate,
        settings: configuration.settings,
        localServerId: configuration.localServerId,
        onSent: async () => {
          await hide();
          draft.setState("");
          setShowRequested(false);
          setConfiguration(null);
        },
      },
    [configuration, draft, hide, onFocusInput, simulate],
  );

  if (!configuration || !agentLauncher) return null;
  return (
    <NewWorkspaceScreen
      key={configuration.id}
      serverId={configuration.settings.project?.serverId ?? configuration.localServerId ?? ""}
      draftId={configuration.id}
      agentLauncher={agentLauncher}
    />
  );
}
