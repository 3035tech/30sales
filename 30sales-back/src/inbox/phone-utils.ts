/**
 * Normalizes recognizable Brazilian phone numbers to international format
 * (55 + DDD + subscriber) required by messaging providers.
 *
 * Rules applied in order:
 *   12 digits "55" + DDD + 8-digit subscriber starting with 6–9
 *     → insert "9" after the DDD  (e.g. 553182172391 → 5531982172391)
 *   10 digits (DDD + 8-digit subscriber) starting with 6–9
 *     → insert "9" and prepend "55"  (e.g. 3198217239 → 5531998217239)
 *   10 digits (DDD + 8-digit landline subscriber) starting with 2–5
 *     → prepend "55" (e.g. 1132345678 → 551132345678)
 *   11 digits without "55" (DDD + 9-digit subscriber already with the 9)
 *     → prepend "55"  (e.g. 31991725100 → 5531991725100)
 *
 * Numbers already in international format and unrecognised lengths are returned
 * unchanged. A 10-digit mobile gets the ninth digit only when its subscriber
 * prefix identifies the Brazilian mobile range; landlines never get that digit.
 */
export function normalizeBrazilianPhone(digits: string): string {
  if (digits.length === 12 && digits.startsWith('55')) {
    const subscriber = digits.slice(4);
    if (/^[6-9]/.test(subscriber)) return digits.slice(0, 4) + '9' + subscriber;
    if (/^[2-5]/.test(subscriber)) return digits;
  }
  if (digits.length === 10) {
    const subscriber = digits.slice(2);
    if (/^[6-9]/.test(subscriber)) return '55' + digits.slice(0, 2) + '9' + subscriber;
    if (/^[2-5]/.test(subscriber)) return '55' + digits;
  }
  if (digits.length === 11 && !digits.startsWith('55') && /^9/.test(digits.slice(2))) return '55' + digits;
  return digits;
}

/** Returns canonical and legacy Brazilian spellings for matching stored phones. */
export function brazilianPhoneMatchCandidates(digits: string): string[] {
  const normalized = normalizeBrazilianPhone(digits.replace(/\D/g, ''));
  const candidates = new Set([normalized]);
  if (normalized.startsWith('55') && (normalized.length === 12 || normalized.length === 13)) {
    candidates.add(normalized.slice(2));
    if (normalized.length === 13 && normalized[4] === '9') {
      candidates.add(normalized.slice(0, 4) + normalized.slice(5));
      candidates.add(normalized.slice(2, 4) + normalized.slice(5));
    }
  }
  return [...candidates];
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
