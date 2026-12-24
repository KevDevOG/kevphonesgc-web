/**
 * Parses a budget typed by a customer. A separator followed by exactly three digits is a
 * thousands separator ("1.200 €" is 1200, not 1.2); any other comma is the decimal separator.
 * Returns null when empty and NaN when it is not a number, so the server action rejects it.
 */
export function parseBudgetInput(raw: string): number | null {
  if (!raw.trim()) return null
  const cleaned = raw
    .replace(/[^\d.,]/g, '')
    .replace(/[.,](?=\d{3}(?!\d))/g, '')
    .replace(',', '.')
  return cleaned ? Number(cleaned) : NaN
}
