import type { OrderItemRecord } from '../types/order'
import { useLanguage } from '../lib/language'

/**
 * One dish on an order, the way the kitchen reads it: the weight the guest typed,
 * how to cook it, and the add-ons with their counts. The same line is printed on the
 * customer's confirmation, the kitchen board and the archive, so the three never disagree.
 */
export default function OrderItemDetail({ item }: { item: OrderItemRecord }) {
  const { lang } = useLanguage()
  const L = (ar: string, en: string) => (lang === 'en' ? en : ar)
  const weight = item.weight_kg ? Number(item.weight_kg) : null
  const cooking = item.cooking ?? null
  const addons = item.addons ?? []

  return (
    <>
      <span className="break-words font-bold">
        {item.product_name_snapshot}
        {weight !== null && <span dir="ltr" className="tabular-nums"> {weight} {L('كيلو', 'kg')}</span>}
        {cooking && <span className="font-normal"> · {cooking}</span>}
      </span>
      {addons.length > 0 && (
        <span className="ms-1 text-brand-strong">
          {' + '}
          {addons.map((addon) => `${addon.name}${(addon.quantity ?? 1) > 1 ? ` ×${addon.quantity}` : ''}`).join(L('، ', ', '))}
        </span>
      )}
    </>
  )
}
