import type { CartLine } from '../types/cart'

/** The shop's own numbers are written the way people write them (0100…, with a leading
 *  zero). A wa.me link wants the country code instead, and Egypt is 20. */
export function whatsappDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  return digits.startsWith('0') ? `2${digits}` : digits
}

function amount(value: number): string {
  return `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })} جنيه`
}

/**
 * The order as a WhatsApp message: what was picked, in the guest's own words for the
 * weight, the cooking and the cleaning, with the line price and the total. A shop reading
 * this on a phone has everything the kitchen needs without asking back.
 */
export function orderMessageText(lines: CartLine[], total: number, shopName: string): string {
  const rows = lines.map((line) => {
    const details = [line.weightKg ? `${line.weightKg} كيلو` : null, line.cooking].filter(Boolean).join(' · ')
    const extras = line.addons.length
      ? ' + ' + line.addons.map((addon) => (addon.quantity > 1 ? `${addon.name} ×${addon.quantity}` : addon.name)).join(' + ')
      : ''
    const unit = (Math.round(line.unitPrice * 100) * (line.weightKg ?? 1) + line.addons.reduce((sum, addon) => sum + Math.round(addon.price * 100) * addon.quantity, 0)) / 100
    const head = `${line.productName}${details ? ` (${details})` : ''}${extras}`
    return `• ${head} × ${line.quantity} = ${amount(unit * line.quantity)}`
  })
  return [
    `طلب جديد من منيو ${shopName}:`,
    '',
    ...rows,
    ...lines.filter((line) => line.notes?.trim()).map((line) => `ملاحظة على ${line.productName}: ${line.notes}`),
    '',
    `الإجمالي: ${amount(total)}`,
  ].join('\n')
}

export function whatsappOrderHref(phone: string, lines: CartLine[], total: number, shopName: string): string {
  return `https://wa.me/${whatsappDigits(phone)}?text=${encodeURIComponent(orderMessageText(lines, total, shopName))}`
}
