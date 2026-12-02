import { useCallback, useState } from "react";
import { Volume2, VolumeX } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import { HeaderToggleButton } from "@/components/headers/header-toggle-button";
import { getDesktopHost } from "@/desktop/host";
import { hasDesktopSoundControls } from "@/desktop/notification-sounds";
import { useDesktopSettings } from "@/desktop/settings/desktop-settings";
import { useDesktopIpcErrorReporter } from "@/desktop/hooks/desktop-ipc-error";

const VolumeOn = withUnistyles(Volume2, (theme) => ({ color: theme.colors.foregroundMuted }));
const VolumeOff = withUnistyles(VolumeX, (theme) => ({ color: theme.colors.foregroundMuted }));

export function NotificationSoundToggle({ visible = true }: { visible?: boolean }) {
  return visible && hasDesktopSoundControls() ? <MacNotificationSoundToggle /> : null;
}

function MacNotificationSoundToggle() {
  const { t } = useTranslation();
  const { settings, isLoading } = useDesktopSettings();
  const [pending, setPending] = useState(false);
  const reportError = useDesktopIpcErrorReporter();
  const enabled = settings.notifications.playSound;
  const Icon = enabled ? VolumeOn : VolumeOff;
  const label = t(
    enabled ? "settings.notificationSounds.mute" : "settings.notificationSounds.unmute",
  );

  const toggle = useCallback(async () => {
    setPending(true);
    try {
      await getDesktopHost()?.notification?.toggleSound?.();
    } catch (error) {
      reportError({
        error,
        message: t("desktop.settings.saveFailed"),
        logLabel: "[Notification sounds] Failed to toggle",
      });
    } finally {
      setPending(false);
    }
  }, [reportError, t]);

  return (
    <HeaderToggleButton
      accessibilityRole="button"
      accessibilityLabel={label}
      tooltipLabel={label}
      tooltipKeys={[]}
      tooltipSide="bottom"
      disabled={isLoading || pending}
      testID="desktop-notification-sound-toggle"
      onPress={toggle}
    >
      <Icon size={16} strokeWidth={1.5} />
    </HeaderToggleButton>
  );
}
