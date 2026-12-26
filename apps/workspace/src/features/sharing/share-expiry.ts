export const SHARE_EXPIRY_OPTIONS = [
  { value: "never", label: "Never", days: null },
  { value: "1", label: "1 day", days: 1 },
  { value: "7", label: "7 days", days: 7 },
  { value: "30", label: "30 days", days: 30 },
] as const;

export type ShareExpiryChoice = (typeof SHARE_EXPIRY_OPTIONS)[number]["value"];

/**
 * @name shareExpiresAt
 * @description The expiry in epoch seconds for a choice made now, or null for a
 * link that stays up until it is removed.
 *
 * @example
 * const expiresAt = shareExpiresAt("7", Date.now());
 */
export function shareExpiresAt(choice: ShareExpiryChoice, nowMs: number): number | null {
  const days = SHARE_EXPIRY_OPTIONS.find((option) => option.value === choice)?.days ?? null;
  return days === null ? null : Math.floor(nowMs / 1_000) + days * 86_400;
}
