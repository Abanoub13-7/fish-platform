import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Minus, Plus, Trash2, X } from 'lucide-react'
import { useShopPath } from '../context/ShopContext'
import { useCart } from '../context/CartContext'
import { createOrder, OrderError } from '../lib/orders'
import { backend } from '../backend'
import { rememberCustomerOrder } from '../lib/customerOrderStorage'
import { useLanguage } from '../lib/language'
import { sizeLabelAr } from '../lib/sizes'
import { useOnline } from '../hooks/useOnline'
import type { TableSession } from '../lib/tables'

interface CartDrawerProps {
  onClose: () => void
  tableSession: TableSession | null
}

/**
 * The guest's order, for a table in the shop.
 *
 * This is dine-in: the order belongs to a table, the kitchen cooks it, and it lands in the
 * shop's own orders board. There is no address, no delivery fee, no minimum and no phone
 * number to type at a table - the only thing the order needs beyond the dishes is the table
 * it came from, and that came with the QR the guest scanned.
 */
export default function CartDrawer({ onClose, tableSession }: CartDrawerProps) {
  const { lines, subtotal, incrementLine, decrementLine, removeLine, setAddonQuantity, clearCart, availableAddons, catalogNames, sizeLabelsEn } = useCart()
  const { t, money, lang, pick } = useLanguage()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const p = useShopPath()
  const online = useOnline()

  const L = (ar: string, en: string) => (lang === 'en' ? en : ar)
  const tableNumber = tableSession?.table_number ?? null
  const canSubmit = Boolean(tableSession) && lines.length > 0 && !submitting && online && backend.configured

  async function handleConfirm() {
    if (!canSubmit || !tableSession) return
    setError(null)
    setSubmitting(true)
    try {
      const order = await createOrder(lines, tableSession.session_id)
      rememberCustomerOrder(order)
      clearCart()
      onClose()
      navigate(p('order'), { state: { token: order.public_token } })
    } catch (err) {
      setError(
        err instanceof OrderError && err.code === 'table-closed'
          ? t('tableClosedError')
          : err instanceof OrderError && err.code === 'table-required'
            ? t('tableRequiredError')
            : err instanceof OrderError ? err.userMessage : t('unexpectedError'),
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={t('cartReview')} className="fixed inset-0 z-40 flex flex-col justify-end bg-ink/45 sm:items-center sm:justify-center sm:p-6">
      <div className="flex max-h-[88dvh] w-full flex-col rounded-t-[26px] bg-paper pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-w-md sm:rounded-[24px] sm:pb-0">
        <div className="flex items-center justify-between border-b border-line px-4 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-bold text-ink">{t('cart')}</h2>
            {tableNumber !== null && (
              <p className="mt-0.5 text-[12px] font-bold text-brand-strong">{L(`طاولة ${tableNumber}`, `Table ${tableNumber}`)}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted-43 hover:bg-paper-92 active:scale-95"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {lines.length === 0 ? (
            <div className="mx-auto mt-16 max-w-xs text-center"><p className="text-sm text-muted-50">{t('cartEmpty')}</p></div>
          ) : (
            <div className="flex flex-col gap-2">
              {lines.map((line) => {
                const live = catalogNames.get(line.productId + '__' + line.sizeLabel)
                const name = pick(live?.nameEn, live?.name ?? line.productName)
                const sizeText = lang === 'en' ? (sizeLabelsEn[line.sizeLabel] ?? line.sizeLabel) : sizeLabelAr(line.sizeLabel)
                const addonName = (addon: { id: string; name: string }) => {
                  const current = availableAddons.find((item) => item.id === addon.id)
                  return pick(current?.nameEn, current?.name ?? addon.name)
                }
                const addonsCents = line.addons.reduce((sum, addon) => sum + Math.round(addon.price * 100) * addon.quantity, 0)
                const unit = (Math.round(line.unitPrice * 100) * (line.weightKg ?? 1) + addonsCents) / 100
                return (
                  <div key={line.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-2 rounded-[18px] border border-line bg-white px-3 py-3.5 shadow-sm sm:gap-3 sm:px-3.5">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-bold text-[14px] leading-snug text-ink">{name}</p>
                      <p className="text-[12px] text-accent-ink">
                        {/* The line's own price, nothing more: at the table there is no base price to
                        compare against, and the weight already says what this price buys. */}
                        {line.weightKg ? <><span dir="ltr" className="tabular-nums">{line.weightKg}</span> {lang === 'en' ? 'kg' : 'كيلو'} · {money(line.unitPrice)} {lang === 'en' ? 'per kg' : 'للكيلو'}</> : <>{sizeText} · {money(line.unitPrice)}</>}
                        {line.addons.length > 0 && ' + ' + t('extras') + ' ' + money(addonsCents / 100)}
                      </p>
                      {line.cooking && (
                        <p className="text-[11.5px] font-bold leading-5 text-brand-strong">{line.cooking}</p>
                      )}
                      {line.addons.length > 0 && (
                        <div className="mt-1 space-y-1 rounded-lg bg-brand-94 px-2 py-1">
                          <p className="text-[11px] font-bold text-brand-strong">{t('extras')}</p>
                          {line.addons.map((addon) => (
                            <div key={addon.id} className="flex items-center justify-between gap-2 text-[11px] leading-5 text-brand-strong">
                              <span className="min-w-0 truncate">{addonName(addon)} · {money(addon.price)}</span>
                              <span className="flex shrink-0 items-center gap-1">
                                <button type="button" aria-label={`${t('decrease')} ${addonName(addon)}`} onClick={() => setAddonQuantity(line.key, addon.id, addon.quantity - 1)} className="flex h-6 w-6 items-center justify-center rounded-full border border-line-86b bg-white text-muted-40 active:scale-90">
                                  <Minus className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <span className="w-4 text-center font-extrabold tabular-nums">{addon.quantity}</span>
                                <button type="button" aria-label={`${t('increase')} ${addonName(addon)}`} onClick={() => setAddonQuantity(line.key, addon.id, addon.quantity + 1)} className="flex h-6 w-6 items-center justify-center rounded-full border border-line-86b bg-white text-muted-40 active:scale-90">
                                  <Plus className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {line.notes && (
                        <p className="mt-1.5 rounded-lg bg-paper-95 px-2 py-1 text-[11px] leading-5 text-muted">
                          <span className="font-bold text-muted-35">{t('lineNotes')}: </span>{line.notes}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center rounded-full border border-line-86b bg-paper-97">
                      <button type="button" onClick={() => decrementLine(line.key)} aria-label={t('decrease')} className="flex h-8 w-8 items-center justify-center text-muted-40 active:scale-90">
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <span className="w-5 text-center text-sm font-bold text-ink">{line.quantity}</span>
                      <button type="button" onClick={() => incrementLine(line.key)} aria-label={t('increase')} className="flex h-8 w-8 items-center justify-center text-muted-40 active:scale-90">
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <p className="w-14 shrink-0 text-end text-sm font-extrabold text-ink">{money(unit * line.quantity)}</p>

                    <button type="button" onClick={() => removeLine(line.key)} aria-label={`${t('removeItem')} ${name}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-accent-51 hover:bg-accent-95 active:scale-90">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {lines.length > 0 && (
          <div className="border-t border-line bg-white px-4 py-4">
            {!backend.configured && (
              <p className="mb-2 rounded-lg bg-clay-500/15 px-3 py-2 text-center text-[12.5px] text-clay-500/90">{t('ordersOffline')}</p>
            )}
            {error && (
              <p className="mb-2 rounded-lg bg-clay-500/15 px-3 py-2 text-center text-[12.5px] text-clay-500/90">{error}</p>
            )}
            {!tableSession && (
              <p className="mb-2 rounded-lg bg-gold-300/25 px-3 py-2 text-center text-[12.5px] font-bold text-ink">
                {L('الطلب من داخل المحل: امسح الكود اللي على طاولتك واطلب.', 'Ordering is at the table: scan the code on your table.')}
              </p>
            )}
            <div className="mb-1 flex items-center justify-between text-[13px] text-muted-50">
              <span>{L('الطلبات', 'Items')}</span>
              <span>{money(subtotal)}</span>
            </div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm text-muted-50">{t('total')}</span>
              <span className="font-display text-xl text-brand-strong">{money(subtotal)}</span>
            </div>
            {!online && (
              <p role="status" className="mb-2 rounded-lg bg-amber-100 px-3 py-2 text-center text-[12px] font-bold leading-5 text-amber-900">
                {L('مفيش نت: الطلب مش هينفع يتبعت دلوقتي.', 'No connection: the order cannot be sent now.')}
              </p>
            )}
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!canSubmit}
              className="w-full rounded-[14px] bg-brand py-3.5 text-center font-bold text-on-brand transition-colors hover:bg-brand-29 active:scale-[0.98] disabled:opacity-40"
            >
              {submitting ? t('submitting') : L('أرسل الطلب للمطبخ', 'Send the order to the kitchen')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
