import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  notificationSoundEnabled,
  NOTIFICATION_SOUNDS,
  type NotificationSound,
} from "@getpaseo/protocol/notification-sounds";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { settingsStyles } from "@/styles/settings";
import { playDesktopSound, useAvailableDesktopSounds } from "@/desktop/notification-sounds";
import type { DesktopSettings } from "@/desktop/settings/desktop-settings";
import { useToast } from "@/contexts/toast-context";

type SetSound = (sound: NotificationSound, enabled: boolean) => void;

export function NotificationSoundPreferences({
  notifications,
  isSaving,
  setSound,
}: {
  notifications: DesktopSettings["notifications"];
  isSaving: boolean;
  setSound: SetSound;
}) {
  const available = useAvailableDesktopSounds(true);
  return (
    <View style={settingsStyles.card} testID="desktop-notification-sound-preferences">
      {NOTIFICATION_SOUNDS.map((sound, index) => (
        <SoundPreferenceRow
          key={sound}
          sound={sound}
          bordered={index > 0}
          canPreview={notifications.playSound && available.data?.includes(sound) === true}
          missing={available.isSuccess && !available.data.includes(sound)}
          enabled={notificationSoundEnabled(sound, notifications.sounds)}
          isSaving={isSaving}
          setSound={setSound}
        />
      ))}
    </View>
  );
}

function SoundPreferenceRow({
  sound,
  bordered,
  canPreview,
  missing,
  enabled,
  isSaving,
  setSound,
}: {
  sound: NotificationSound;
  bordered: boolean;
  canPreview: boolean;
  missing: boolean;
  enabled: boolean;
  isSaving: boolean;
  setSound: SetSound;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const label = t(`settings.notificationSounds.alerts.${sound}`);
  const preview = useCallback(async () => {
    if (!(await playDesktopSound(sound))) toast.error(t("settings.notificationSounds.unavailable"));
  }, [sound, t, toast]);
  const change = useCallback((value: boolean) => setSound(sound, value), [setSound, sound]);

  return (
    <View style={[settingsStyles.row, bordered && settingsStyles.rowBorder]}>
      <View style={settingsStyles.rowContent}>
        <Text style={settingsStyles.rowTitle}>{label}</Text>
        {missing ? (
          <Text style={settingsStyles.rowHint}>{t("settings.notificationSounds.unavailable")}</Text>
        ) : null}
      </View>
      <View style={styles.controls}>
        <Button
          variant="outline"
          size="sm"
          accessibilityLabel={`${t("settings.notificationSounds.listen")} · ${label}`}
          testID={`desktop-notification-preview-${sound}`}
          disabled={!canPreview}
          onPress={preview}
        >
          {t("settings.notificationSounds.listen")}
        </Button>
        <Switch
          accessibilityLabel={label}
          testID={`desktop-notification-sound-${sound}`}
          value={enabled}
          disabled={isSaving}
          onValueChange={change}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  controls: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
}));
