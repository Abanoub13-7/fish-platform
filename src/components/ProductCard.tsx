import { memo, useRef, useState } from 'react'
import { Check, ChevronDown, Fish, Minus, Plus, ShoppingBag } from 'lucide-react'
import type { Product } from '../types/menu'
import { useCart } from '../context/CartContext'
import SizeSelector from './SizeSelector'
import { MAX_QUANTITY } from '../context/CartContext'
import { useLanguage } from '../lib/language'
import { useShopOrdersEnabled } from '../context/ShopContext'

interface ProductCardProps {
  product: Product
}

/** A fish the shop sells by the kilo. The row's price is one kilo, so the guest has to
 *  say how much of a kilo they want before a price means anything. */
const KILO = 'كيلو'

/** The three steps a kilo of fish is ordered in. None of them is pre-picked: a default
 *  weight or a default cooking method would put a number in the kitchen that the guest
 *  never chose. */
/** The weight is typed, in quarters: 1, 1.25, 1.5 and anything else the guest wants.
 *  The step buttons move by a quarter because that is how fish is sold by the hand. */
const WEIGHT_STEP = 0.25
const WEIGHT_MAX = 50
/** The smallest amount of a kilo the shop sells: a row opens at one kilo and cannot go
 *  under it, by the owner's instruction. The step buttons still move by a quarter above it. */
const WEIGHT_MIN = 1

/** Arabic-Indic digits and a comma are what the phone keyboard offers here. */
function parseWeight(raw: string): number | null {
  const cleaned = raw
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(',', '.')
    .replace(/[^0-9.]/g, '')
  if (!cleaned) return null
  const value = Number(cleaned)
  if (!Number.isFinite(value) || value <= 0) return null
  // One kilo is the floor: a smaller number is lifted to it rather than accepted.
  return Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, Math.round(value * 100) / 100))
}
const COOKING = [
  { label: 'مقلي', labelEn: 'Fried' },
  { label: 'مشوي ردة', labelEn: 'Grilled on corn' },
  { label: 'مشوي زيت وليمون', labelEn: 'Grilled, oil and lemon' },
  { label: 'سنجاري', labelEn: 'Singari' },
]

interface ChipGroupProps {
  label: string
  requiredLabel: string
  missing: boolean
  options: { value: string; text: string }[]
  value: string | null
  onPick: (value: string) => void
}

function ChipGroup({ label, requiredLabel, missing, options, value, onPick }: ChipGroupProps) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 flex items-baseline justify-between gap-2 text-[10px] font-bold text-muted-50">
        <span>{label}</span>
        {missing && (
          <span className="rounded bg-accent-95 px-1.5 py-0.5 text-[9.5px] font-extrabold text-accent-51">{requiredLabel}</span>
        )}
      </p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {options.map((option) => {
          const checked = option.value === value
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => onPick(option.value)}
              className={
                'flex h-8 items-center rounded-full border px-2.5 text-[11.5px] font-bold transition-colors duration-150 motion-reduce:transition-none ' +
                (checked ? 'border-brand bg-brand text-white' : 'border-line bg-white text-muted-40 active:bg-paper-97')
              }
            >
              {option.text}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function ProductCard({ product }: ProductCardProps) {
  const { addLine, addonsForProduct } = useCart()
  // On a menu-only shop the card is a picture and a price: nothing to open, nothing to add.
  const ordersEnabled = useShopOrdersEnabled()
  const { t, pick, money, lang } = useLanguage()
  const L = (ar: string, en: string) => (lang === 'en' ? en : ar)
  const [selectedSize, setSelectedSize] = useState(product.sizes[0]?.label ?? '')
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([])
  const [quantity, setQuantity] = useState(1)
  const [notes, setNotes] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [justAdded, setJustAdded] = useState(false)
  // A kilo row opens at one kilo: the smallest amount the shop sells, already said.
  const [weightText, setWeightText] = useState('1')
  const [cooking, setCooking] = useState<string | null>(null)
  const cardRef = useRef<HTMLElement | null>(null)

  const activeSize = product.sizes.find((s) => s.label === selectedSize) ?? product.sizes[0]
  const perKilo = activeSize?.label === KILO
  const weightKg = parseWeight(weightText)
  // A kilo of fish cannot leave the row without a weight and a cooking method: the
  // kitchen has nothing to do with the order until both are said.
  const optionsReady = !perKilo || (weightKg !== null && cooking !== null)
  // The owner decides per product, and per size, which add-ons are offered.
  const productAddons = addonsForProduct(product.id, activeSize?.label ?? '')
  const selectedAddons = productAddons.filter((addon) => selectedAddonIds.includes(addon.id))
  const addonsTotal = selectedAddons.reduce((sum, addon) => sum + addon.price, 0)
  // Piasters, so 100 × 1.25 is 125 and never 124.99999. Rounded once, at the end.
  const kiloPrice = Math.round((activeSize?.price ?? 0) * 100)
  const weight = perKilo ? (weightKg ?? 0) : 1
  const unitTotal = (Math.round(kiloPrice * weight) + Math.round(addonsTotal * 100)) / 100

  /** Opening a row has to bring its add control into view, and the order bar is fixed over
   *  the bottom of the screen, so the row scrolls with room left under it. */
  function toggleExpanded() {
    const next = !expanded
    setExpanded(next)
    if (!next) return
    // The order bar is fixed over the bottom of the screen, so "nearest" is not enough:
    // the opened row is taller than the screen and its add control would land under the
    // bar. Measure the bar and scroll the row's bottom clear of it.
    // Measure after the row has finished opening: while the panel is still animating
    // its height, the row's bottom is not where the guest will see it.
    window.setTimeout(() => {
      const row = cardRef.current
      if (!row) return
      const bar = document.querySelector('[data-order-bar]') as HTMLElement | null
      const barHeight = bar?.getBoundingClientRect().height ?? 0
      const overflow = row.getBoundingClientRect().bottom - (window.innerHeight - barHeight)
      if (overflow > 0) window.scrollBy({ top: overflow + 10 })
    }, 280)
  }

  function handleAdd() {
    if (!activeSize || !optionsReady) return
    addLine({
      productId: product.id,
      productName: product.name,
      sizeLabel: activeSize.label,
      // The price of one unit, not of this line: a kilo of fish is stored at its kilo
      // price and the weight is applied once, by the cart, so 1.25 كيلو of a 100 جنيه
      // fish is 125 and never 156.25. A piece-priced dish has no weight, so its unit
      // is the line price.
      unitPrice: perKilo ? (activeSize?.price ?? 0) : unitTotal - addonsTotal,
      quantity,
      notes,
      addons: selectedAddons.map(({ id, name, price }) => ({ id, name, price, quantity: 1 })),
      ...(perKilo ? { weightKg: weightKg ?? undefined, cooking: cooking ?? undefined } : {}),
    })
    setQuantity(1)
    setNotes('')
    setSelectedAddonIds([])
    setWeightText('')
    setCooking(null)
    setJustAdded(true)
    window.setTimeout(() => setJustAdded(false), 1400)
  }

  return (
    <article ref={cardRef} className="min-w-0 scroll-mb-[calc(5.2rem+env(safe-area-inset-bottom))] scroll-mt-36 overflow-hidden rounded-[14px] border border-line bg-white shadow-[0_5px_16px_rgba(56,44,24,0.05)] transition-shadow duration-200 hover:shadow-[0_8px_20px_rgba(56,44,24,0.09)] motion-reduce:transition-none">
      <button type="button" onClick={toggleExpanded} aria-expanded={expanded} className="flex w-full items-stretch gap-3 px-3 py-3 text-right">
        {/* Every row carries the same square on the same edge, at the same size: a dish with a
            photo shows the photo, a dish without one shows the shop's own blue tile with the
            fish line in it. No grey placeholder, and a photo added later lands in this frame
            without moving anything else. */}
        <span className="relative h-[64px] w-[64px] shrink-0 self-center overflow-hidden rounded-[14px]">
          {product.imageUrl ? (
            <img
              src={product.imageUrl}
              alt=""
              width={64}
              height={64}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="grid h-full w-full place-items-center bg-brand-96 ring-1 ring-inset ring-brand/10"
            >
              <Fish className="h-[26px] w-[26px] text-brand-strong/30" strokeWidth={1.7} />
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="block min-w-0 truncate text-[15.5px] font-extrabold leading-snug text-ink">{pick(product.nameEn, product.name)}</span>
            {product.seasonalPrice && <span className="shrink-0 rounded-full border border-accent-84 bg-accent-96 px-2 py-0.5 text-[10px] font-bold text-accent-ink-36">{t('seasonal')}</span>}
          </span>
          {product.ingredients && <span className="line-clamp-2 text-[11px] leading-[1.5] text-muted-50">{pick(product.ingredientsEn, product.ingredients)}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {/* The price is the number a guest scans down the column, so it is the largest
              thing in the row and every row lines up on it. */}
          <span className="flex min-w-[4.4rem] flex-col items-end justify-center text-brand-strong">
            <span className="whitespace-nowrap text-[17px] font-extrabold leading-tight tabular-nums">
              {money(activeSize?.price ?? 0)}
            </span>
            {/* only the fish is sold by weight; a platter, a sandwich or a bowl of rice is a
                piece price, and "1900 للكيلو" on a six-person platter reads as a kilo price */}
            {perKilo && (
              <span className="mt-0.5 text-[9.5px] font-bold leading-tight text-muted-55">{t('perKilo')}</span>
            )}
          </span>
          <ChevronDown className={'h-4 w-4 text-muted-61 transition-transform duration-200 ease-out motion-reduce:transition-none ' + (expanded ? 'rotate-180' : '')} aria-hidden="true" />
        </span>
      </button>
      <div className={`${ordersEnabled ? 'grid' : 'hidden'} transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
        <div className="overflow-hidden"><div className={"flex flex-col gap-2.5 border-t border-paper-90 px-3 pb-3 pt-2.5 transition-transform duration-200 ease-out motion-reduce:transition-none " + (expanded ? 'translate-y-0' : '-translate-y-1')}>
        <div className="min-w-0">
            {product.ingredients && (
              <p className="sr-only">{pick(product.ingredientsEn, product.ingredients)}</p>
            )}
            {product.needsReview && (
              <p className="mt-1 inline-flex items-center gap-1 rounded bg-accent-95 px-1.5 py-0.5 text-[10.5px] font-semibold text-accent-51">
                {t('reviewNeeded')}
              </p>
            )}
        </div>
      <div className="flex flex-col gap-2.5">
        <SizeSelector sizes={product.sizes} selectedLabel={activeSize?.label ?? ''} onSelect={(label) => { setSelectedSize(label); setSelectedAddonIds((current) => current.filter((id) => addonsForProduct(product.id, label).some((addon) => addon.id === id))) }} />

        {perKilo && (
          <div className="flex flex-col gap-2 rounded-xl border border-paper-90 bg-paper-97/60 px-2 py-2">
            <div className="min-w-0">
              <p className="mb-1.5 flex items-baseline justify-between gap-2 text-[10px] font-bold text-muted-50">
                <span>{L('الوزن بالكيلو', 'Weight in kilos')}</span>
                {weightKg === null && (
                  <span className="rounded bg-accent-95 px-1.5 py-0.5 text-[9.5px] font-extrabold text-accent-51">{L('مطلوب', 'Required')}</span>
                )}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={L('أنقص ربع كيلو', 'Quarter kilo less')}
                  // One kilo is the floor: the button stops there instead of quietly clamping.
                  disabled={weightKg !== null && weightKg <= WEIGHT_MIN}
                  onClick={() => setWeightText(String(Math.max(WEIGHT_MIN, Math.round(((weightKg ?? WEIGHT_MIN) - WEIGHT_STEP) * 100) / 100)))}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line-86b bg-white text-muted-40 active:scale-90 disabled:opacity-40 disabled:active:scale-100 motion-reduce:transform-none"
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-line bg-white px-2">
                  <input
                    value={weightText}
                    onChange={(event) => setWeightText(event.target.value)}
                    inputMode="decimal"
                    dir="ltr"
                    aria-label={L('الوزن بالكيلو', 'Weight in kilos')}
                    placeholder={L('مثال ١.٢٥', 'e.g. 1.25')}
                    className="h-9 w-full min-w-0 bg-transparent text-center text-[16px] font-bold tabular-nums text-ink outline-none placeholder:text-[12px] placeholder:font-normal placeholder:text-muted-61"
                  />
                  <span className="shrink-0 text-[11px] font-bold text-muted-50">{L('كيلو', 'kg')}</span>
                </div>
                <button
                  type="button"
                  aria-label={L('زود ربع كيلو', 'Quarter kilo more')}
                  onClick={() => setWeightText(String(Math.min(WEIGHT_MAX, Math.round(((weightKg ?? WEIGHT_MIN) + WEIGHT_STEP) * 100) / 100)))}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line-86b bg-white text-muted-40 active:scale-90 motion-reduce:transform-none"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <ChipGroup
              label={L('التسوية', 'Cooking')}
              requiredLabel={L('مطلوب', 'Required')}
              missing={cooking === null}
              options={COOKING.map((option) => ({ value: option.label, text: L(option.label, option.labelEn) }))}
              value={cooking}
              onPick={setCooking}
            />
          </div>
        )}

        {productAddons.length > 0 && (
          <div className="min-w-0">
            <p className="mb-1.5 flex items-baseline justify-between gap-2 text-[10px] font-bold text-muted-50">
              <span>{t('optionalAddons')}</span>
              {selectedAddons.length > 0 && <span className="text-brand-strong">{money(addonsTotal)}</span>}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {productAddons.map((addon) => {
                const checked = selectedAddonIds.includes(addon.id)
                const label = pick(addon.nameEn, addon.name)
                return (
                  <button
                    key={addon.id}
                    type="button"
                    aria-pressed={checked}
                    aria-label={`${label} +${money(addon.price)}`}
                    onClick={() => setSelectedAddonIds((current) => checked ? current.filter((id) => id !== addon.id) : [...current, addon.id])}
                    className={
                      'flex h-8 items-center gap-1 rounded-full border px-2 text-[11px] font-bold transition-colors duration-150 motion-reduce:transition-none ' +
                      (checked ? 'border-brand bg-brand-94 text-brand-strong' : 'border-line bg-white text-muted-40 active:bg-paper-97')
                    }
                  >
                    <span className={'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border ' + (checked ? 'border-brand bg-brand text-white' : 'border-line-86b bg-white')}>
                      {checked && <Check className="h-2.5 w-2.5" aria-hidden="true" />}
                    </span>
                    <span className="max-w-[7.5rem] truncate">{label}</span>
                    <span className="shrink-0 opacity-75">+{money(addon.price)}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <label className="block">
          <span className="sr-only">{t('notes')}</span>
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={500}
            placeholder={t('notes')}
            className="block h-10 w-full rounded-lg border border-line bg-paper-97 px-2.5 text-[16px] text-ink outline-none placeholder:text-muted-61 focus:border-brand focus:ring-2 focus:ring-brand/10"
          />
        </label>

        {/* The running total sits on the same line as the add button and moves with the
            weight, so the guest sees what half a kilo costs before they commit to it. */}
        {perKilo && weightKg !== null && (
          <p className="flex items-baseline justify-between gap-2 text-[11.5px] font-bold text-muted-50" aria-live="polite">
            <span dir="ltr" className="tabular-nums">{weightKg} × {money(activeSize?.price ?? 0)}</span>
            <span className="text-[13.5px] text-brand-strong">{money(unitTotal)}</span>
          </p>
        )}
        {perKilo && !optionsReady && (
          <p className="text-[11px] font-bold leading-5 text-accent-51">
            {L('اكتب الوزن واختار التسوية الأول', 'Type the weight and pick the cooking first')}
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center rounded-full border border-line-86b bg-paper-97">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              aria-label={t('decrease')}
              className="flex h-8 w-8 items-center justify-center text-muted-40 active:scale-90 motion-reduce:transform-none"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="w-5 text-center text-sm font-bold text-ink" aria-live="polite">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(MAX_QUANTITY, q + 1))}
              aria-label={t('increase')}
              className="flex h-8 w-8 items-center justify-center text-muted-40 active:scale-90 motion-reduce:transform-none"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleAdd}
            disabled={!activeSize || !optionsReady}
            aria-label={`${t('add')} ${pick(product.nameEn, product.name)}`}
            className={
              'flex h-9 min-w-[104px] items-center justify-center gap-1.5 rounded-full px-4 text-sm font-bold transition-colors duration-150 active:scale-95 disabled:opacity-40 motion-reduce:transform-none ' +
              (justAdded ? 'bg-brand text-white' : 'bg-accent text-on-accent hover:bg-accent-67')
            }
          >
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            {justAdded ? t('added') : t('add')}
            {!justAdded && optionsReady && <span className="text-[11px] opacity-80">{money(unitTotal)}</span>}
          </button>
        </div>
      </div></div></div></div>
    </article>
  )
}

export default memo(ProductCard)
