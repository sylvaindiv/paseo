export const NOTIFICATION_SOUND_FILES = {
  "session-start": "session-start",
  prompt: "prompt",
  "rapid-prompts": "rapid-prompts",
  question: "input-required",
  permission: "input-required",
  plan: "input-required",
  completed: "completed",
  failed: "failed",
  compaction: "compaction",
  "idle-reminder": "idle-reminder",
  "quota-warning": "quota-warning",
  "quota-exhausted": "quota-warning",
  "quota-reset": "quota-reset",
  "quota-special": "quota-special",
} as const;

export type NotificationSound = keyof typeof NOTIFICATION_SOUND_FILES;
export type NotificationSoundChoices = Partial<Record<NotificationSound, boolean>>;

export const NOTIFICATION_SOUNDS = Object.keys(NOTIFICATION_SOUND_FILES) as NotificationSound[];

export function isNotificationSound(value: unknown): value is NotificationSound {
  return typeof value === "string" && Object.hasOwn(NOTIFICATION_SOUND_FILES, value);
}

export function readNotificationSoundChoices(value: unknown): NotificationSoundChoices | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  return Object.fromEntries(
    NOTIFICATION_SOUNDS.flatMap((sound) =>
      typeof input[sound] === "boolean" ? [[sound, input[sound]]] : [],
    ),
  );
}

export function notificationSoundEnabled(
  sound: NotificationSound,
  choices: NotificationSoundChoices | undefined,
): boolean {
  return choices?.[sound] ?? sound !== "prompt";
}
