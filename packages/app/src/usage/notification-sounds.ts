import type { NotificationSound } from "@getpaseo/protocol/notification-sounds";
import type { AvailableUsageReport, UsageReportEntry, UsageWindow } from "./types";

type CollectSound = (sound: NotificationSound, ...parts: Array<string | number>) => void;

function percentUsed(window: UsageWindow): number | undefined {
  return window.usedPct ?? (window.remainingPct != null ? 100 - window.remainingPct : undefined);
}

function collectResetCardSounds(
  old: AvailableUsageReport["resetCredits"],
  next: AvailableUsageReport["resetCredits"],
  previouslyObservedAt: number,
  observedAt: number,
  add: CollectSound,
): void {
  if (!old || !next?.count) return;
  const oldExpiry = old.expiresAt ? Date.parse(old.expiresAt) : null;
  const expiry = next.expiresAt ? Date.parse(next.expiresAt) : null;
  const replacedExpiredCard =
    next.count === old.count &&
    expiry !== null &&
    oldExpiry !== null &&
    expiry > oldExpiry &&
    observedAt >= oldExpiry;
  if (next.count > old.count || replacedExpiredCard) {
    add("quota-special", "arrival", next.count, next.expiresAt ?? observedAt);
    return;
  }
  if (expiry !== null && expiry === oldExpiry) {
    const warningAt = expiry - 7 * 24 * 60 * 60 * 1000;
    if (previouslyObservedAt < warningAt && observedAt >= warningAt && observedAt < expiry) {
      add("quota-special", "expiry", next.expiresAt ?? expiry);
    }
  }
}

function collectQuotaWindowSound(
  old: UsageWindow,
  next: UsageWindow,
  consumedResetCard: string | null,
  observedAt: number,
  add: CollectSound,
): void {
  const used = percentUsed(next);
  const oldUsed = percentUsed(old);
  if (used === undefined || oldUsed === undefined) return;
  if (old.resetsAt && next.resetsAt && Date.parse(next.resetsAt) > Date.parse(old.resetsAt)) {
    if (observedAt >= Date.parse(old.resetsAt)) add("quota-reset", next.id, old.resetsAt);
    else if (consumedResetCard && used < oldUsed) add("quota-special", "used", consumedResetCard);
    return;
  }
  const cycle = next.resetsAt ?? observedAt;
  if (used >= 100 && oldUsed < 100) add("quota-exhausted", next.id, cycle);
  else if (used >= 80 && oldUsed < 80) add("quota-warning", next.id, cycle);
}

export function usageNotificationSounds(
  previous: UsageReportEntry | undefined,
  next: UsageReportEntry,
): Array<{ sound: NotificationSound; key: string }> {
  if (!previous || previous.report.status !== "available" || next.report.status !== "available") {
    return [];
  }
  const previousAt = Date.parse(previous.fetchedAt);
  const observedAt = Date.parse(next.fetchedAt);
  if (observedAt <= previousAt) return [];

  const sounds = new Map<string, NotificationSound>();
  const add: CollectSound = (sound, ...parts) => {
    sounds.set(JSON.stringify([next.id, sound, ...parts]), sound);
  };
  const oldCredits = previous.report.resetCredits;
  const credits = next.report.resetCredits;
  collectResetCardSounds(oldCredits, credits, previousAt, observedAt, add);
  const consumedResetCard =
    oldCredits && credits && credits.count < oldCredits.count
      ? JSON.stringify([oldCredits.count, credits.count, oldCredits.expiresAt ?? next.fetchedAt])
      : null;

  for (const window of next.report.windows) {
    const old = previous.report.windows.find(({ id }) => id === window.id);
    if (old) collectQuotaWindowSound(old, window, consumedResetCard, observedAt, add);
  }
  return Array.from(sounds, ([key, sound]) => ({ key, sound }));
}
