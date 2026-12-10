import { Search, MapPin, Languages, ClipboardList, Utensils } from 'lucide-react'
import { useShopBadge, useShopLogo, useStoreConfig } from '../context/ShopContext'
import { useLanguage } from '../lib/language'

interface HeaderProps {
  onSearchOpen: () => void
  onStoreInfoOpen: () => void
  /** The table this phone is ordering from, when it came in on a table code. */
  tableNumber?: number | null
  /** Orders this phone placed, when there are any to look back at. */
  ordersCount?: number
  ordersOpen?: boolean
  onOrdersOpen?: () => void
  ordersButtonRef?: React.Ref<HTMLButtonElement>
}

export default function Header({
  onSearchOpen,
  onStoreInfoOpen,
  tableNumber = null,
  ordersCount = 0,
  ordersOpen = false,
  onOrdersOpen,
  ordersButtonRef,
}: HeaderProps) {
  const storeConfig = useStoreConfig()
  const logo = useShopLogo()
  const badge = useShopBadge()
  const { t, tf, pick, toggle, lang } = useLanguage()
  return (
    <header className="sticky top-0 z-30 bg-brand text-on-brand shadow-[0_6px_18px_rgb(var(--brand)/0.22)]">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* A shop that has a round badge wears it: the mark alone on a white disc, which
              still reads as a shark at 40px. Everyone else keeps the uploaded logo in the
              white card, or the two blues meet on the brand bar and it disappears. */}
          {badge ? (
            <img
              src={badge}
              alt={storeConfig.nameAr}
              className="h-10 w-10 shrink-0 rounded-full bg-white object-contain shadow-sm sm:h-11 sm:w-11"
              fetchPriority="high"
            />
          ) : (
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-white p-1 shadow-sm sm:h-11 sm:w-11">
              <img src={logo} alt={storeConfig.nameAr} className="h-full w-full object-contain" fetchPriority="high" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="break-words font-display text-[15px] font-extrabold leading-tight text-on-brand sm:text-lg">{pick(storeConfig.nameEn, storeConfig.nameAr)}</h1>
            {/* In English the line above is already the English name, so repeating it here
                would only eat the room the name needs. In Arabic it stays as the second line. */}
            {lang === 'ar' && storeConfig.nameEn && storeConfig.nameEn !== storeConfig.nameAr && (
              <p className="truncate text-[10.5px] leading-tight tracking-wide text-on-brand/70">{storeConfig.nameEn}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onStoreInfoOpen}
            aria-label={t('storeInfo')}
            className="inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-full border border-white/30 bg-white/10 text-xs font-bold text-on-brand transition-colors hover:bg-white/20 active:scale-95 sm:h-10 sm:w-auto sm:px-3"
          >
            <MapPin className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            <span className="hidden sm:inline">{t('storeInfo')}</span>
          </button>
          <button
            type="button"
            onClick={onSearchOpen}
            aria-label={t('searchMenu')}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/30 bg-white/10 text-on-brand transition-colors hover:bg-white/20 active:scale-95 sm:h-10 sm:w-10"
          >
            <Search className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
          </button>
          {/* One tap flips the whole menu. The label always names the other language, so it
              reads as the way out of the one you are in. */}
          <button
            type="button"
            onClick={toggle}
            aria-label={t('switchToEnglish')}
            lang={t('switchToEnglish') === 'English' ? 'en' : 'ar'}
            className="flex h-9 min-w-9 items-center justify-center gap-1 rounded-full border border-white/30 bg-white/10 px-2 text-[11px] font-extrabold text-on-brand transition-colors hover:bg-white/20 active:scale-95 sm:h-10 sm:min-w-10 sm:px-2.5 sm:text-xs"
          >
            <Languages className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            {t('switchToEnglish')}
          </button>
        </div>
      </div>
      {/* The shop's address, and on the same line the two things a guest at a table needs:
          the table the order will go to and the orders they already sent. Both are chips on
          this line rather than bars of their own, so the menu starts that much higher, and
          they stay on screen because the header is sticky. */}
      <div className="mx-auto flex max-w-6xl items-center gap-1.5 px-3 pb-2 text-[11px] text-on-brand/75 sm:px-6">
        <MapPin className="h-3.5 w-3.5 shrink-0 text-on-brand/70" aria-hidden="true" />
        {/* The address follows the language like the name does: the English line when the shop
            has one and the menu is in English, the Arabic one otherwise. */}
        <span className="min-w-0 flex-1 leading-snug line-clamp-2">{pick(storeConfig.addressEn, storeConfig.address)}</span>
        {tableNumber ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-extrabold text-on-brand">
            <Utensils className="h-3 w-3" aria-hidden="true" />
            {tf('tableChip', { n: String(tableNumber) })}
          </span>
        ) : null}
        {ordersCount > 0 && onOrdersOpen ? (
          <button
            ref={ordersButtonRef}
            type="button"
            onClick={onOrdersOpen}
            aria-haspopup="dialog"
            aria-expanded={ordersOpen}
            aria-label={`${t('previousOrders')} · ${ordersCount}`}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/30 bg-white/10 px-2 py-0.5 text-[10px] font-bold text-on-brand transition-colors hover:bg-white/20 active:scale-95"
          >
            <ClipboardList className="h-3 w-3" aria-hidden="true" />
            {t('previousOrdersShort')}
            <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-extrabold text-on-brand">{ordersCount}</span>
          </button>
        ) : null}
      </div>
    </header>
  )
}
