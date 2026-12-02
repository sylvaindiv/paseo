import { useEffect, useRef } from "react";
import { useFetchQuery } from "@/data/query";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import {
  isNotificationSound,
  notificationSoundEnabled,
  type NotificationSound,
} from "@getpaseo/protocol/notification-sounds";
import { getDesktopHost, isElectronRuntimeMac } from "@/desktop/host";
import { useDesktopSettings } from "@/desktop/settings/desktop-settings";
import { useSessionStore } from "@/stores/session-store";
import { useHostReportsUsage, useUsageReportsForSounds } from "@/usage/queries";
import { usageNotificationSounds } from "@/usage/notification-sounds";
import type { UsageReportEntry } from "@/usage/types";

const QUOTA_SOUNDS = ["quota-warning", "quota-exhausted", "quota-reset", "quota-special"] as const;

export function hasDesktopSoundControls(): boolean {
  return isElectronRuntimeMac() && typeof getDesktopHost()?.notification?.playSound === "function";
}

export function useAvailableDesktopSounds(enabled: boolean) {
  return useFetchQuery({
    queryKey: ["desktop-notification-sounds"],
    queryFn: async () => {
      const available = await getDesktopHost()?.notification?.availableSounds?.();
      return Array.isArray(available) ? available.filter(isNotificationSound) : [];
    },
    enabled,
    staleTimeMs: 30_000,
    dataShape: "list",
  });
}

export async function playDesktopSound(
  sound: NotificationSound,
  eventId?: string,
): Promise<boolean> {
  try {
    return (await getDesktopHost()?.notification?.playSound?.(sound, eventId)) === true;
  } catch (error) {
    console.warn("[Notification sounds] Playback unavailable", error);
    return false;
  }
}

export function useDesktopAgentSounds(
  client: DaemonClient,
  serverId: string,
  backgroundEffects: boolean,
): boolean {
  const available = hasDesktopSoundControls() && backgroundEffects;
  const supported = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.agentNotificationSounds === true,
  );
  const enabled = available && supported;
  useEffect(() => {
    if (!enabled) return;
    const feed = client.observeEvents(["agent.notification_sound"]);
    const unsubscribe = feed.subscribe({
      snapshot: () => {},
      update: (message) => {
        if (message.type !== "agent.notification_sound") return;
        const { sound, eventId } = message.payload;
        void playDesktopSound(sound, eventId);
      },
    });
    return () => {
      unsubscribe();
      void feed
        .release()
        .catch((error) => console.warn("[Notification sounds] Feed release failed", error));
    };
  }, [client, enabled]);
  return enabled;
}

export function useDesktopQuotaSounds(serverId: string, backgroundEffects: boolean): void {
  const available = hasDesktopSoundControls() && backgroundEffects;
  const samples = useAvailableDesktopSounds(available).data;
  const connected = useHostReportsUsage(serverId);
  const { settings, isLoading } = useDesktopSettings();
  const enabled =
    available &&
    !isLoading &&
    connected &&
    settings.notifications.playSound &&
    QUOTA_SOUNDS.some(
      (sound) =>
        samples?.includes(sound) && notificationSoundEnabled(sound, settings.notifications.sounds),
    );
  const usage = useUsageReportsForSounds(serverId, enabled);
  const previous = useRef(new Map<string, UsageReportEntry>());
  const initialQueryRead = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled) {
      previous.current.clear();
      initialQueryRead.current = null;
      return;
    }
    if (initialQueryRead.current === null) {
      initialQueryRead.current = usage.dataUpdatedAt;
      return;
    }
    if (usage.dataUpdatedAt <= initialQueryRead.current) return;
    for (const report of usage.data ?? []) {
      if (report.report.status !== "available") continue;
      const before = previous.current.get(report.id);
      if (before && Date.parse(before.fetchedAt) >= Date.parse(report.fetchedAt)) continue;
      previous.current.set(report.id, report);
      for (const alert of usageNotificationSounds(before, report)) {
        void playDesktopSound(alert.sound, JSON.stringify([serverId, alert.key]));
      }
    }
  }, [enabled, serverId, usage.data, usage.dataUpdatedAt]);
}
