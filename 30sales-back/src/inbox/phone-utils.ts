/**
 * Normalizes Brazilian mobile phone numbers by inserting the mandatory "9" digit
 * before the subscriber number for 8-digit mobile numbers that pre-date the reform.
 *
 * Rules:
 *   12 digits starting with "55" + DDD + 8-digit subscriber starting with 6–9
 *     → insert "9" after the DDD  (e.g. 553182172391 → 5531982172391)
 *   10 digits (DDD + 8-digit subscriber) starting with 6–9
 *     → insert "9" after the DDD  (e.g. 3182172391 → 31982172391)
 *
 * Numbers that already have the 9, landlines (starting with 2–5), and non-Brazilian
 * numbers are returned unchanged.
 */
export function normalizeBrazilianMobile(digits: string): string {
  if (digits.length === 12 && digits.startsWith('55')) {
    const subscriber = digits.slice(4);
    if (/^[6-9]/.test(subscriber)) return digits.slice(0, 4) + '9' + subscriber;
  }
  if (digits.length === 10) {
    const subscriber = digits.slice(2);
    if (/^[6-9]/.test(subscriber)) return digits.slice(0, 2) + '9' + subscriber;
  }
  return digits;
}

/**
 * Returns true when the digit string looks like a Brazilian landline.
 * Landlines have an 8-digit subscriber starting with 2–5 (not a mobile prefix).
 */
export function isBrazilianLandline(digits: string): boolean {
  if (digits.length === 12 && digits.startsWith('55')) return /^[2-5]/.test(digits.slice(4));
  if (digits.length === 10) return /^[2-5]/.test(digits.slice(2));
  return false;
}
