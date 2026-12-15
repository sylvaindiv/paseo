import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Unmatched } from "expo-router";
import { createStore } from "zustand/vanilla";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { isWeb } from "@/constants/platform";
import { getDesktopHost, type DesktopHostBridge } from "@/desktop/host";
import { hasActiveWebOverlay } from "@/lib/overlay-root";
import { NewWorkspaceScreen } from "@/screens/new-workspace-screen";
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
  setPickerExpanded,
  onShown,
  simulate,
}: NonNullable<DesktopHostBridge["agentLauncher"]>) {
  const [draft] = useState(() => createStore<string>(() => ""));
  const [draftId, setDraftId] = useState(generateDraftId);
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
      focus();
    });
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("mousemove", handleMouseMove);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("mousemove", handleMouseMove);
      ignoreMouse(false);
      setPickerExpanded?.(false);
    };
  }, [hide, ignoreMouse, onShown, setPickerExpanded]);

  const agentLauncher = useMemo(
    () => ({
      textSource: { getSnapshot: draft.getState, subscribe: draft.subscribe },
      editText: draft.setState,
      onFocusInput,
      setPickerExpanded,
      simulate,
      onSent: async () => {
        await hide();
        draft.setState("");
        setDraftId(generateDraftId());
      },
    }),
    [draft, hide, onFocusInput, setPickerExpanded, simulate],
  );

  return (
    <NewWorkspaceScreen key={draftId} serverId="" draftId={draftId} agentLauncher={agentLauncher} />
  );
}
