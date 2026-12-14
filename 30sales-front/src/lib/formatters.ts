export function displayValue(value: string | null | undefined): string | null {
  const normalized = value?.trim()
  return normalized && !['null', 'undefined'].includes(normalized.toLowerCase()) ? normalized : null
}
