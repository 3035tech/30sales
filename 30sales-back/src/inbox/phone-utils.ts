/**
 * Normalizes Brazilian mobile phone numbers to the full 13-digit international
 * format (55 + DDD + 9-digit subscriber) required by the Evolution API.
 *
 * Rules applied in order:
 *   12 digits "55" + DDD + 8-digit subscriber starting with 6–9
 *     → insert "9" after the DDD  (e.g. 553182172391 → 5531982172391)
 *   10 digits (DDD + 8-digit subscriber) starting with 6–9
 *     → insert "9" and prepend "55"  (e.g. 3182172391 → 5531982172391)
 *   11 digits without "55" (DDD + 9-digit subscriber already with the 9)
 *     → prepend "55"  (e.g. 31991725100 → 5531991725100)
 *
 * Numbers already in full 13-digit format, landlines, and unrecognised lengths
 * are returned unchanged.
 */
export function normalizeBrazilianMobile(digits: string): string {
  if (digits.length === 12 && digits.startsWith('55')) {
    const subscriber = digits.slice(4);
    if (/^[6-9]/.test(subscriber)) return digits.slice(0, 4) + '9' + subscriber;
  }
  if (digits.length === 10) {
    const subscriber = digits.slice(2);
    if (/^[6-9]/.test(subscriber)) return '55' + digits.slice(0, 2) + '9' + subscriber;
  }
  if (digits.length === 11 && !digits.startsWith('55')) return '55' + digits;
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
