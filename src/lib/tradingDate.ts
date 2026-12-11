/**
 * The shop's trading date.
 *
 * A shop in Cairo is open while the server is still on yesterday's UTC date: between
 * midnight and 02:00 in December the menu was cutting off at the UTC day, so it kept
 * showing yesterday's price, while the till (which took the newest row with no cutoff)
 * could charge tomorrow's. One date, Cairo, is used by the price editor, the customer
 * menu, the printed sheet and the order layer, and every one of them picks the newest
 * price row that is dated on or before it.
 */
export const SHOP_TIME_ZONE = 'Africa/Cairo'

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SHOP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** `YYYY-MM-DD` for the shop's own day, at the instant given. */
export function tradingDate(instant: Date = new Date()): string {
  // en-CA is the locale that writes the date as YYYY-MM-DD.
  return formatter.format(instant)
}

/** The newest price row dated on or before the trading date; a later row never applies. */
export function pickTradingPriceRow<T extends { date?: string | null }>(rows: T[], date: string): T | null {
  let best: T | null = null
  for (const row of rows) {
    const rowDate = String(row.date ?? '')
    if (!rowDate || rowDate > date) continue
    if (!best || rowDate > String(best.date ?? '')) best = row
  }
  return best
}
