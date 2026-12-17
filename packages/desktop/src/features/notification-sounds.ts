import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  isNotificationSound,
  notificationSoundEnabled,
  NOTIFICATION_SOUND_FILES,
  NOTIFICATION_SOUNDS,
  type NotificationSound,
} from "@getpaseo/protocol/notification-sounds";
import { app, ipcMain } from "electron";
import type { DesktopSettings } from "../settings/desktop-settings.js";
import {
  getDesktopSettingsStore,
  onDesktopSettingsChanged,
} from "../settings/desktop-settings-electron.js";

function samplePath(sound: NotificationSound): string {
  return path.join(
    app.getPath("appData"),
    "Paseo Sounds",
    `${NOTIFICATION_SOUND_FILES[sound]}.wav`,
  );
}

export function hasNotificationSound(sound: NotificationSound): boolean {
  return process.platform === "darwin" && existsSync(samplePath(sound));
}

interface SoundRequest {
  sound?: unknown;
  eventId?: unknown;
}

export function registerNotificationSounds({ muted = false } = {}): void {
  if (process.platform !== "darwin") return;
  const store = getDesktopSettingsStore();
  const heard = new Set<string>();
  const pending: Array<{ sound: NotificationSound; preview: boolean }> = [];
  let notifications: DesktopSettings["notifications"] | undefined;
  let playing: ChildProcess | undefined;

  const playNext = (): void => {
    if (playing || !notifications?.playSound) return;
    while (pending.length > 0) {
      const request = pending.shift();
      if (!request) return;
      if (!request.preview && !notificationSoundEnabled(request.sound, notifications.sounds))
        continue;
      const child = spawn("/usr/bin/afplay", [samplePath(request.sound)], { stdio: "ignore" });
      playing = child;
      child.once("error", (error) => console.warn("[notification sounds]", error.message));
      child.once("close", () => {
        if (playing === child) playing = undefined;
        playNext();
      });
      return;
    }
  };

  const sync = (settings: DesktopSettings): void => {
    notifications = settings.notifications;
    if (!notifications.playSound) {
      pending.length = 0;
      playing?.kill();
    }
  };

  const unlisten = onDesktopSettingsChanged(sync);
  void store
    .get()
    .then(sync)
    .catch((error) => console.warn("[notification sounds]", error));
  app.once("will-quit", () => {
    unlisten();
    pending.length = 0;
    playing?.kill();
  });

  ipcMain.handle("paseo:notification:toggleSound", () => store.toggleNotificationSound());
  ipcMain.handle("paseo:notification:availableSounds", () =>
    NOTIFICATION_SOUNDS.filter(hasNotificationSound),
  );
  ipcMain.handle("paseo:notification:playSound", async (_event, input?: SoundRequest) => {
    const sound = input?.sound;
    const eventId = input?.eventId;
    if (muted || !isNotificationSound(sound) || !hasNotificationSound(sound)) return false;
    if (
      eventId !== undefined &&
      (typeof eventId !== "string" || eventId.length > 512 || !eventId)
    ) {
      return false;
    }
    const current = (await store.get()).notifications;
    if (eventId) {
      if (heard.has(eventId)) return false;
      heard.add(eventId);
      if (heard.size > 2048) {
        const oldest = heard.values().next().value;
        if (oldest) heard.delete(oldest);
      }
    }
    if (!current.playSound || (eventId && !notificationSoundEnabled(sound, current.sounds)))
      return false;
    if (pending.length >= 12) return false;
    notifications ??= current;
    pending.push({ sound, preview: eventId === undefined });
    playNext();
    return true;
  });
}
